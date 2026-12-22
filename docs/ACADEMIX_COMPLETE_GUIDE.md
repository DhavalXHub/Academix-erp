# Academix: the complete project guide

This document explains the whole project from scratch: what it is, how it works, how it is built and deployed, how it
was tested, and what its limits are. It was written on 2026-12-17 from the repositories at `D:\Academix` (branch
`feature/academix-ai`, last commit `bd33c0e`) and `D:\GenQuiz` (branch `feature/academix-integration`, last commit
`02eeba1`).

> **How to read the claims.** **(tested)** means it was run and the result observed during the engineering work.
> **(not tested)** means it is designed or documented but was not exercised. **(owner action)** means it is still
> waiting on a decision or check by the project owner.

---

## Contents

1. [What Academix is](#1-what-academix-is)
2. [The people and their roles](#2-the-people-and-their-roles)
3. [How a quiz travels through the system](#3-how-a-quiz-travels-through-the-system)
4. [Architecture](#4-architecture)
5. [Technology stack](#5-technology-stack)
6. [Repository layout](#6-repository-layout)
7. [Data model](#7-data-model)
8. [Backend in detail](#8-backend-in-detail)
9. [Functional modules](#9-functional-modules)
10. [Academix AI: the GenQuiz integration](#10-academix-ai-the-genquiz-integration)
11. [Inside GenQuiz](#11-inside-genquiz)
12. [Frontend in detail](#12-frontend-in-detail)
13. [Security, privacy and data protection](#13-security-privacy-and-data-protection)
14. [Configuration reference](#14-configuration-reference)
15. [Running it: development](#15-running-it-development)
16. [Running it: Docker](#16-running-it-docker)
17. [Production hosting on Render](#17-production-hosting-on-render)
18. [Testing and continuous integration](#18-testing-and-continuous-integration)
19. [Measured AI results](#19-measured-ai-results)
20. [Operations, monitoring and rollback](#20-operations-monitoring-and-rollback)
21. [Decisions that belong to the owner](#21-decisions-that-belong-to-the-owner)
22. [Known limits](#22-known-limits)
23. [How the project got here](#23-how-the-project-got-here)
24. [Troubleshooting](#24-troubleshooting)
25. [Glossary](#25-glossary)

---

## 1. What Academix is

**Academix is a college ERP and learning management system with a built-in generative-AI assessment engine.**

One web application serves administrators, faculty and students. Administrators run the academic structure,
admissions, timetable and finance. Faculty teach courses: they upload material, take attendance (including live QR
check-in), set assignments and quizzes, and grade. Students follow their courses, submit work, take quizzes, see
results and pay fees.

On top of this sits **Academix AI**, powered by a separate Python service called **GenQuiz**. Faculty can turn a
course PDF into multiple-choice questions, review and correct them, and publish them as an ordinary quiz. Students can
ask an **AI Tutor** questions about their course PDFs and get answers with page citations.

The central design rule: **AI drafts, the teacher decides.** Nothing the AI generates reaches a student until a
faculty member has reviewed and approved it, and every AI question carries the evidence and page it came from.

| | |
|---|---|
| Live app | https://academix-d6jk.onrender.com (Render free tier; the first request after idle takes 20–30 s) |
| Repository | https://github.com/DhavalXHub/Academix-erp |
| Demo video | https://youtu.be/NNCnvQNx45E |

What the platform contains:

| Area | What it does |
|---|---|
| Public site | Landing page, pricing page, public admission application form, login |
| Admin area | Users, departments/programs/batches/sections/subjects, courses, enrollments, timetable, academic calendar, admissions review, announcements, finance, analytics, audit log |
| Faculty area | Courses and rosters, attendance (manual and QR), materials, assignments and grading, quizzes and attempt review, question bank, **AI Studio**, gradebook, results, doubts, mentorship, leave, messages |
| Student area | Dashboard, courses and materials, assignments with reminders, quizzes and results, **My Topics**, **AI Tutor**, attendance, QR scanner, fees and receipts, doubts, mentorship, messages |
| Real-time | Live notifications, desktop notifications, messaging with typing indicators, live QR attendance |
| AI | Question generation from PDFs, evidence checking, faculty review and approval, Word/PDF export, grounded tutor, "Explain this topic" |

---

## 2. The people and their roles

Three roles exist (`User.role` in `server/models/User.js`): `admin`, `faculty`, `student`. Student and Faculty
profiles point at the core `User` record.

| Role | Can do | Cannot do |
|---|---|---|
| **Visitor** (not signed in) | See the landing and pricing pages, submit an admission application, sign in | Reach any `/admin`, `/faculty` or `/student` page or any protected API |
| **Student** | Everything in their own courses: materials, assignments, quizzes, results, topics, tutor, attendance, fees, doubts, mentorship, messages | See other students' attempts or results, see answer keys, use faculty or admin tools |
| **Faculty** | Teach the courses where they are `primaryFaculty`: roster, attendance, materials, assignments, quizzes, question bank, AI Studio, grades, doubts, mentorship | Touch another faculty member's courses or AI drafts, manage users or finance |
| **Admin** | Run the institution: users, structure, courses, enrollments, timetable, admissions, announcements, finance, analytics, audit log | n/a |

Authorisation is enforced on the server in three layers:

1. `protect` checks the access JWT and sets `req.user = { id, role }`.
2. `authorize(...)` / `authorizeRoles(...)` checks the route's allowed roles.
3. **Ownership checks in the services**: faculty ↔ `course.primaryFaculty`, student ↔ an active `Enrollment`,
   AI draft ↔ `draft.faculty`, attempt ↔ `attempt.student`.

The frontend `ProtectedRoute` only improves the user experience; it is never trusted as authorisation. The full
permission matrix is in `docs/RBAC_Manual.md`. Role refusals (403 for the wrong role, 403 for another faculty
member's draft, 401 without a token) were checked against the API **(tested)**.

---

## 3. How a quiz travels through the system

The quiz is the heart of the assessment flow. It can be written by hand, built from the question bank, or generated
by AI. All three end up as the same `Quiz` document, so scoring and results work the same way.

```
 faculty
   │  choose course + PDF + topic + difficulty + count (+ consent for cloud AI)
   ▼
┌──────────────────┐   Express fetches the PDF from Cloudinary (SSRF-safe),
│  AI DRAFT        │   sends it to GenQuiz, asks for questions in small batches
│  generating      │──► each question: structure check, evidence check against the PDF,
└────────┬─────────┘    malformed check, duplicate check, page check
         ▼
┌──────────────────┐   faculty edit / remove / add / regenerate questions,
│  AI DRAFT ready  │   see evidence quote, page and verification status,
└────────┬─────────┘   can download the set as Word or PDF
         │  "I reviewed every question" (+ extra confirmation if any is unverified)
         ▼
┌──────────────────┐   approval is atomic: one draft → exactly one quiz;
│  QUIZ (draft)    │   approved questions are copied into the course question bank
│  isActive=false  │◄── (manual quizzes and quizzes built from the bank start here too)
└────────┬─────────┘
         ▼  publish
┌──────────────────┐
│  QUIZ published  │──► students in course_<id> get a notification
└────────┬─────────┘
         ▼  student starts (one attempt per student per quiz)
┌──────────────────┐   per-student question and option order; timer; autosave
│  ATTEMPT         │
└────────┬─────────┘
         ▼  submit (or time runs out)
┌──────────────────┐   the server scores by original option position;
│  RESULT          │──► student sees score and which answers were wrong (not the right options),
└──────────────────┘    topic scores, practice nudge below 40%, "Explain this topic"
                        faculty see attempt counts and each student's attempt
```

Rules that hold throughout:
- **One attempt** per student per quiz.
- The server scores the attempt; **answer keys are never sent to the browser** before or after the attempt.
- Students see which answers were wrong but **not the correct options**, so keys do not spread to classmates.
- Shuffling never moves options such as "All of the above".
- Answers are stored by **original** option position, so reports and rollbacks stay valid.

---

## 4. Architecture

### 4.1 Logical architecture

```
┌──────────────────────────────── Browser ─────────────────────────────────┐
│  React 18 single-page app (Vite build, lazy-loaded pages per role)        │
│  Axios (Bearer token + CSRF header + silent refresh) · socket.io-client   │
└───────────────┬───────────────────────────────────────┬──────────────────┘
                │ HTTPS  (same origin: Express serves    │ WebSocket (JWT)
                │ the built SPA and the API)             │
┌───────────────▼───────────────────────────────────────▼──────────────────┐
│  Express API  (server/server.js)                                          │
│  requestContext → securityHeaders → rate limit → JSON/cookies → CSRF      │
│  → audit → CORS → /api/v1/<module> → SPA + fallback → errorHandler        │
│                                                                            │
│  routes → controllers → services → models                                  │
│  Socket.IO rooms (user_, role_, course_, qr_session_)                      │
│  reminder scheduler (every minute) · in-process AI job runner              │
└───────┬───────────────────────┬──────────────────────────────┬────────────┘
        │ Mongoose               │ HTTPS SDK                     │ HTTPS + X-Service-Token
┌───────▼────────┐     ┌─────────▼─────────┐        ┌───────────▼──────────────────┐
│ MongoDB Atlas  │     │ Cloudinary        │        │ GenQuiz integration gateway  │
│ (source of     │     │ PDFs, images,     │        │ (FastAPI)                    │
│  truth)        │     │ materials         │        │ PyMuPDF → BM25+MMR →         │
└────────────────┘     └───────────────────┘        │ Groq | local LoRA | demo     │
                                                    │ SQLite cache (disposable)    │
                                                    └──────────────────────────────┘
```

Key design decisions:

| Decision | Reason |
|---|---|
| **The browser never calls GenQuiz** | Authentication, roles, ownership, consent and rate limits live in one place. GenQuiz trusts only the service token. |
| **MongoDB is the single source of truth** | GenQuiz's SQLite and uploads are disposable. If GenQuiz loses its disk, Academix re-uploads the PDF from Cloudinary. |
| **AI data in its own collections** | `aiquizdrafts` and `aimaterialindexes` can be dropped without touching quizzes, attempts or results. |
| **Approved AI questions become ordinary quizzes** | The existing scoring engine, one-attempt rule and result screens are reused unchanged. |
| **Features behind flags** | Without `GENQUIZ_SERVICE_TOKEN`, Academix behaves exactly as it did before AI was added. |
| **Layered backend** | Thin HTTP handlers; business rules and ownership checks live in services, where they are unit-tested. |
| **One deployable unit** | Express serves the built client from `client/dist`, so there is one origin and one Render service. |
| **Versioned API** | `/api/v1/*`, plus a legacy `/api/*` alias for the old HTML frontend. |

### 4.2 Deployment architecture (current)

```
 Users ──HTTPS──► Render web service "Academix" (Node, free, Singapore)
                  academix-d6jk.onrender.com · branch feature/academix-ai · auto-deploy on commit
                     │                     │                         │
                     ▼                     ▼                         ▼
               MongoDB Atlas          Cloudinary            Render web service "genquiz-academix-api"
                                                            (Python, free, Oregon)
                                                            genquiz-academix-api.onrender.com
                                                            Groq openai/gpt-oss-120b · data in /tmp
```

---

## 5. Technology stack

### Frontend (`client/`)
| Concern | Technology |
|---|---|
| Framework | React 18.3, TypeScript 5.5 |
| Build | Vite 7, pages code-split with `React.lazy` |
| Styling | Tailwind CSS 4, CSS design tokens, light and dark themes |
| Routing | React Router 6 |
| HTTP | Axios with interceptors (access token, CSRF header, one silent refresh) |
| Real-time | socket.io-client 4.8 |
| Charts | Recharts 2 |
| Icons | lucide-react |
| QR scanning | jsQR |
| Unused | `@emotion/react` and `@emotion/styled` are listed in `package.json` but not imported anywhere |

### Backend (`server/`)
| Concern | Technology |
|---|---|
| Runtime | Node.js 20 (`.nvmrc`), CommonJS |
| Framework | Express 4.18 |
| Database | MongoDB with Mongoose 7 (42 models) |
| Authentication | jsonwebtoken (access JWT), opaque refresh token hashed in the database, bcryptjs |
| Files | multer → Cloudinary (no local disk in production) |
| Real-time | Socket.IO 4.8 |
| Documents | pdfkit (receipts, AI question-set PDF export), a built-in minimal `.docx` writer, `qrcode` |
| Rate limiting | In-memory, or Redis when `REDIS_URL` is set |

### AI service (GenQuiz, `D:\GenQuiz`)
| Concern | Technology |
|---|---|
| Framework | Python 3.12, FastAPI, Uvicorn, Pydantic 2 |
| Storage | SQLAlchemy 2 (async) with SQLite (aiosqlite) |
| PDF extraction | PyMuPDF |
| Retrieval | Lexical **BM25** (own implementation) with **MMR** diversity. This is **not** dense vector RAG. |
| Cloud models | Groq (`openai/gpt-oss-120b` on Render; `qwen/qwen3.8-27b` also supported), OpenAI optional |
| Local model | Qwen2.5-1.5B-Instruct with a LoRA v2 adapter (PEFT, Transformers, bitsandbytes NF4); GPU recommended |
| Offline | "Demo" provider built from a curated seed CSV |

### Infrastructure and tooling
| Concern | Technology |
|---|---|
| Hosting | Render (two free web services) |
| Database | MongoDB Atlas |
| Files and CDN | Cloudinary |
| Containers | Multi-stage `Dockerfile`, `docker-compose.yml` (Mongo 7, Redis 7, API) |
| CI | GitHub Actions: install → `npm test` → client build |
| Testing | `node:test` unit tests, live end-to-end scripts, AI evaluation scripts, pytest (GenQuiz), Lighthouse, browser checks |

---

## 6. Repository layout

```
D:\Academix
├─ server/                       Express API
│  ├─ server.js                  app entry: middleware, routes, SPA, Socket.IO, reminder scheduler
│  ├─ socketServer.js            JWT-authenticated Socket.IO rooms
│  ├─ config/                    db.js, env.js (startup checks), cloudinary.js, aiConfig.js (AI flags)
│  ├─ middleware/                authMiddleware (protect + roles), opsMiddleware (CSRF, headers, rate limit,
│  │                             audit, request id), uploadMiddleware (multer), errorHandler
│  ├─ routes/                    35 route files, one per module
│  ├─ controllers/               thin HTTP handlers
│  ├─ services/                  business logic (quiz, attempt, reminder, analytics, …)
│  │  └─ ai/                     genquizClient, aiAssessmentService, questionMapper, materialSource, quizExport
│  ├─ models/                    42 Mongoose models
│  ├─ utils/                     ApiError, ApiResponse, asyncHandler, cloudinaryUpload, uploadStorage
│  ├─ scripts/backfillQuestionBank.js
│  └─ seedERP.js                 demo data seeder (WIPES the target database)
├─ client/                       React 18 + TypeScript + Vite + Tailwind 4
│  └─ src/
│     ├─ App.tsx                 routes, lazy pages per role
│     ├─ contexts/               AuthContext, SocketContext, ThemeContext
│     ├─ services/               one Axios service per module (api.ts, tokenStore.ts, aiService.ts, …)
│     ├─ components/             QuizRunner, QuizBuilder, NotificationBell, ExplainPanel, ConfirmDialog, …
│     ├─ pages/admin|faculty|student|common
│     └─ utils/                  aiQuestionMeta.ts, receiptPdf.ts, errorHandler.ts
├─ tests/                        unit tests (*.test.js), e2e/ live workflows, eval/ AI evaluation
├─ docs/                         this guide, ACADEMIX_PROJECT_DOCUMENTATION.md (reference layout),
│  │                             RBAC_Manual.md, INDUSTRIALIZATION_ROADMAP.md
│  └─ ai/                        integration guide, progress log, validation findings, eval data, screenshots
├─ archive/                      older reports and one-off scripts, kept for history
├─ Dockerfile  docker-compose.yml  .github/workflows/ci.yml  .env.example
```

```
D:\GenQuiz  (parts Academix uses)
├─ backend/app/
│  ├─ main.py                    original GenQuiz API (documents, quizzes, assistant, diagnostic, adaptive, academy)
│  ├─ integration_main.py        gateway for Academix: service-token check + /api/integration/*,
│  │                             everything else forwarded to main.py unchanged
│  └─ integration_guard.py       Groq rate-limit guard (integration process only)
├─ services/                     pdf_processor, quiz_generator, llm_service, local_model_service, answer_verifier, …
├─ models/genquiz_lora_v2/       LoRA adapter for Qwen2.5-1.5B-Instruct
├─ data/                         SFT datasets (never modified by the integration work)
├─ requirements-api.txt          lean cloud requirements (no torch), used on Render
└─ render.yaml                   Render blueprint for the GenQuiz API
```

---

## 7. Data model

42 Mongoose models in `server/models/`, grouped by domain:

| Domain | Models |
|---|---|
| Identity | `User`, `Student`, `Faculty`, `InstitutionSettings` |
| Academic structure | `Department`, `Program`, `Batch`, `Section`, `Subject`, `Course`, `Enrollment`, `Timetable`, `AcademicCalendar`, `ExamEvent` |
| Admissions | `AdmissionApplication` |
| Attendance | `Attendance`, `AttendanceRecord`, `QRSession` |
| LMS | `CourseMaterial`, `CourseAnnouncement`, `Assignment`, `Submission`, `Quiz`, `QuizAttempt`, `QuestionBankItem`, `Marks`, `ExamResult`, `DoubtQuery`, `MentorshipMeeting`, `MentorshipNote`, `LeaveRequest` |
| Finance | `Invoice`, `Payment` |
| Communication | `Message`, `Notice`, `Notification` |
| Reminders and nudges | `AssignmentReminder`, `ReminderLog`, `WeakTopicNudge` |
| AI | `AIQuizDraft`, `AIMaterialIndex` |
| Audit | `AuditLog` |

The records that matter most for assessment:

| Model | What it holds |
|---|---|
| `Quiz` | Course, faculty, title, time limit, `isActive` (published), `shuffleQuestions` / `shuffleOptions`, and `questions[]` of `{ questionId, text, options[], correctOptionIndex, topic? }` |
| `QuizAttempt` | Quiz, student, start and submit time, answers by **original** option position, `questionOrder` / `optionOrders` (per-student shuffle), score |
| `QuestionBankItem` | Course-scoped reusable question: topic, difficulty, source (AI or manual), page, retired flag |
| `AIQuizDraft` | Faculty, course, material, settings, job status and progress, generation stats, and questions with explanation, `sourcePage`, section, evidence quote, `verificationStatus` and flags. Approved drafts are kept for audit. |
| `AIMaterialIndex` | Links a `CourseMaterial` to its GenQuiz document id (SHA-256), page count and detected sections |

---

## 8. Backend in detail

### 8.1 Request pipeline (`server/server.js`)

1. `requestContext`: request id (`X-Request-Id`) and timing.
2. `securityHeaders`: CSP and hardening headers.
3. Static `/assets` with a one-year immutable cache.
4. Rate limiter: `RATE_LIMIT_PER_MINUTE` per IP (default 240), Redis if configured; AI routes have their own limit.
5. `express.json` (1 MB), `urlencoded`, `cookieParser`.
6. `csrfProtection`, then `auditLogger` (writes `AuditLog` for changes).
7. CORS allow-list: `CLIENT_ORIGIN` (comma-separated), `RENDER_EXTERNAL_URL`, the production domain, and in
   development `localhost:5173` and `localhost:${PORT}`.
8. `/health`, the `/api/v1/*` routes, a JSON 404 for unknown `/api` paths, then the SPA and its `index.html` fallback.
9. `errorHandler`: every error uses the envelope `{ success, data, error, requestId }`.

### 8.2 API groups (`/api/v1/...`)

| Group | Purpose |
|---|---|
| `auth` | register, login, refresh, logout, me |
| `users`, `profile` | user management and profiles |
| `admissions` | public application form; admin review |
| `courses`, `foundation`, `enrollments` | catalogue; departments/programs/batches/sections/subjects; enrollments |
| `timetable`, `academic-calendars`, `exams` | schedules and exam events |
| `attendance`, `qr-attendance` | manual attendance; QR sessions and check-in |
| `materials` | course materials (Cloudinary) |
| `assignments`, `submissions` | assignments, submissions, grading |
| `quizzes`, `attempts`, `results`, `marks` | quizzes, attempts, results, marks |
| `question-bank` | per-course bank; build a quiz from the bank |
| `insights` | topic scores (student and class), weak topics |
| `ai` | AI status, materials and topics, drafts, export, approval, tutor and explain |
| `billing`, `invoices`, `payments` | finance |
| `analytics` | dashboards |
| `messages`, `notifications`, `reminders` | communication and reminders |
| `announcements`, `course-announcements` | notices |
| `faculty`, `faculty-addons`, `admin`, `audit-logs` | role-specific views and admin tools |

AI endpoints (all need a valid JWT and the right role; every `/ai` path returns 401 without a token):

```
GET    /ai/status                                    flags, providers, Groq quota line
GET    /ai/courses/:courseId/materials               PDFs this faculty member may use
GET    /ai/courses/:courseId/materials/:id/topics    sections detected in the PDF
GET    /ai/drafts           POST /ai/drafts          list drafts / start a generation job
GET    /ai/drafts/:id                                poll progress and questions
GET    /ai/drafts/:id/export?format=pdf|docx&answers=1|0   download the question set (faculty, owner only)
PUT    /ai/drafts/:id/questions                      save edits
POST   /ai/drafts/:id/questions/:qid/regenerate      replace one question
POST   /ai/drafts/:id/approve                        create the Quiz (optionally publish) + bank items
POST   /ai/drafts/:id/cancel    DELETE /ai/drafts/:id
POST   /ai/tutor/ask            POST /ai/tutor/explain
```

Quiz, attempt and bank endpoints:

```
GET  /quizzes/course/:courseId   POST /quizzes   PUT /quizzes/:id   DELETE /quizzes/:id
POST /attempts/:id/start   PATCH /attempts/:id/answers   POST /attempts/:id/submit
GET  /attempts/my-attempts   GET /attempts/quiz/:quizId (faculty)
GET  /question-bank/courses/:courseId   POST …/items   POST …/quizzes   PUT /items/:id   PATCH /items/:id/retire
```

### 8.3 Real-time layer (`server/socketServer.js`)

Every socket authenticates with the same JWT. Clients join rooms:

| Room | Joined by | Used for |
|---|---|---|
| `user_<id>` | `connectUser` | personal notifications, messages, reminders, typing indicators |
| `role_<role>` | `connectUser` | role-wide broadcasts |
| `course_<id>` | `joinCourse` (only if enrolled or teaching) | course announcements, quiz-published events |
| `qr_session_<id>` | `joinQRSession` | live QR attendance updates |

The client's `SocketContext` turns events into bell updates, pop-up toasts and, with permission, desktop
notifications.

### 8.4 Background work inside the API process

- **Reminder scheduler:** runs every minute and sends assignment reminders (section 9).
- **AI job runner:** runs generation batches for AI drafts and stores progress in MongoDB so the UI can poll.

Both live in the Express process, so the API must run as **one instance** (section 22).

---

## 9. Functional modules

| Module | How it works |
|---|---|
| **Admissions** | The public form at `/admissions/apply` creates an `AdmissionApplication`; admins accept or reject it and create the student account. |
| **Academic setup** | Departments → programs → batches → sections → subjects → courses (with `primaryFaculty`) → enrollments → timetable and calendar. |
| **Attendance (manual)** | Faculty mark present or absent per session; students see percentages per subject. |
| **Attendance (QR)** | Faculty open a `QRSession` for a set number of minutes. The QR code carries a signed, time-limited token. Students scan it with the in-app scanner (jsQR) and are checked in; the faculty screen updates live. |
| **Materials** | Uploads go through multer to Cloudinary and become `CourseMaterial` records. Enrolled students view and download them. PDFs also feed the AI. |
| **Assignments and reminders** | Faculty set deadlines; students submit; faculty grade. Reminders go out until the student submits: by default 2 days, 24 h, 3 h and 1 h before the deadline. Students can set their own times, reset or switch them off. In-app, pop-up and desktop only: no email or SMS. |
| **Quizzes** | Manual, from the bank, or from AI (section 3). One attempt; per-student shuffle; server-side scoring; faculty attempt review. |
| **Question bank** | Each course has a reusable bank. Approved AI questions are added automatically; faculty add their own, edit or retire items, and build a quiz by topic and difficulty. Duplicates are refused with HTTP 409. |
| **Learning loop** | Students see their score per topic (**My Topics**). A topic below 40% triggers one practice nudge. Faculty see class topic scores and can build a practice quiz on weak topics in one click. |
| **Gradebook and results** | Faculty manage marks and exam results; students see their own. |
| **Finance** | Admins create invoices and record payments; students see dues and history and download PDF receipts. **Records only**: no payment gateway is connected. |
| **Communication** | 1:1 messages with typing indicators, institution and course announcements, doubts (student → faculty), mentorship meetings and notes, leave requests. |
| **Analytics** | Role dashboards: attendance trends, assignment completion, quiz score distribution, revenue, active users (Recharts). |
| **Audit** | Every change is written to `AuditLog` (user, action, path, IP, user agent, request id); admins read it at `/admin/audit-logs`. |

---

## 10. Academix AI: the GenQuiz integration

### 10.1 AI Studio (faculty)

1. **Choose inputs:** a course the faculty member teaches, a PDF material, a topic (sections found in the PDF),
   difficulty, number of questions (up to `AI_MAX_QUESTIONS`) and a provider (Groq, local or demo).
2. **Consent:** cloud providers need a consent tick for that request, or the server answers
   `AI_CLOUD_CONSENT_REQUIRED`. `AI_ALLOW_CLOUD_INFERENCE=false` turns cloud off entirely.
3. **Sending the PDF:** Express downloads it from Cloudinary with an SSRF-safe fetcher (HTTPS only, allow-listed
   hosts, no redirects, no credentials, streamed size cap, `%PDF` check), uploads it to GenQuiz and records the
   SHA-256 id in `AIMaterialIndex`. If GenQuiz has lost the file after a restart, it is uploaded again automatically.
4. **Background job:** all requested questions are asked for in one call (`AI_GENERATION_BATCH_SIZE`, default 10),
   and any shortfall is topped up with GenQuiz's `continue` endpoint. On `gpt-oss-120b` a 10-question set usually
   arrives in one call in about 5–15 s. If GenQuiz reports a `qwen` model (capped at 1,000 output tokens per minute),
   later rounds shrink to 3 questions. The page polls every
   2.5 s and shows "X of N ready · batch K". Faculty can **Stop generation** at any time. Stale jobs are marked failed.
   Each faculty member may run at most `AI_MAX_CONCURRENT_JOBS` jobs at once.
5. **Automatic checks on every question:**
   - **Structure:** 2–6 distinct non-empty options, a valid answer key (formatting repaired, prose refused), length limits.
   - **Evidence:** the quote must appear in the PDF (exactly, or ≥ 80% word-trigram match on one page; no model call).
     A missing quote makes the question *Unverified*; a quote found on another page corrects the page.
   - **Malformed:** a term compared with itself, or placeholder wording, blocks approval.
   - **Duplicates:** identical or reworded stems, or the same answer backed by the same evidence.
   - **Page references:** an unknown page stays empty; it is never shown as "page 0".
6. **Review:** faculty edit the text, options, key and explanation; remove, add or regenerate single questions; and
   see each question's verification status, evidence quote and page.
7. **Download (Word or PDF):** for a ready or approved draft, faculty can download the question set as **Word
   (.docx)** or **PDF**, with or without an answer key. The question paper comes first; the answer key (correct
   option, explanation and page) starts on a new page. Unsaved edits are saved before the file is made. Only the
   draft's owner can download it; drafts still generating or discarded are refused.
8. **Approve:** faculty tick "I reviewed every question", plus an extra confirmation if any question is unverified.
   Approval is atomic (a double-click cannot create two quizzes). It creates a normal `Quiz` through
   `quizService.createQuiz`, either unpublished or **Approve & publish**, and copies every approved question into
   the question bank.

### 10.2 AI Tutor (students; off by default, `AI_TUTOR_ENABLED`)

- A student asks about an enrolled course. Express checks the enrollment and passes the course's five most recent or
  pinned PDFs (by SHA-256 id only) to GenQuiz `/api/integration/tutor/ask`.
- GenQuiz retrieves passages with BM25 + MMR and answers **only from them**, with page citations.
- It refuses when the evidence is too thin; an answer whose citations do not match the retrieved passages is
  replaced by a refusal.
- **Prompt-injection defence:** passages are wrapped in delimiters, tag-like text is neutralised, and the system
  prompt forbids following instructions found inside documents.
- `AI_TUTOR_PROVIDER` is `groq`, `openai`, `local` or `extractive` (no model: returns the cited passages).

### 10.3 Explain this topic

After submitting a quiz, each wrong answer has an **Explain** button that gives a grounded tutor answer about the
concept, with page citations. If the daily model quota is used up, it falls back to the cited passages. It is only
offered after submission, because an explanation can make the answer easy to guess.

### 10.4 Groq free-tier limits and how they are handled

- **Measured limits:** 100 requests/day and 8k tokens/minute on `gpt-oss-120b`; `qwen/qwen3.8-27b` adds a 1k output
  tokens/minute cap, which is why it is slow. GenQuiz sends `reasoning_effort=low` for gpt-oss models.
- **Academix:** a rate-limit error becomes `AI_RATE_LIMITED` (HTTP 429) with **no retry**; questions already made
  are kept.
- **GenQuiz** (`integration_guard.py`): the SDK's hidden retries are off; a daily limit fails at once and later calls
  skip Groq until the reset; a per-minute limit waits as long as Groq says (up to 65 s) and retries once; calls are
  paced from the `x-ratelimit-*` headers.
- AI Studio shows "N of 100 requests left today", or when the limit resets.

---

## 11. Inside GenQuiz

GenQuiz is a standalone GenAI assessment platform with its own API and UI (quizzes, diagnostic, adaptive and
assistant features). It keeps working on its own; Academix uses it through the **integration gateway**.

| Path | Behaviour |
|---|---|
| `/api/system/health` | Public health check |
| `/api/integration/providers` | Available providers and the Groq quota snapshot |
| `/api/integration/tutor/ask` | Grounded tutor |
| `/api/integration/evidence/check` | Checks evidence quotes against the PDF text |
| Everything else (`/api/documents`, `/api/quizzes`, `…/continue`, …) | Forwarded unchanged to the original GenQuiz app |

All `/api/*` paths except health need `X-Service-Token`, compared in constant time. The gateway **fails closed (503)**
if its token is missing or shorter than 32 characters. Swagger and OpenAPI pages are hidden (`/docs` returns 404).

**Generation pipeline:**
1. **Extract:** PyMuPDF reads the text page by page and detects sections.
2. **Chunk:** the text is split into page-aware chunks.
3. **Retrieve:** BM25 ranks chunks against the topic; MMR keeps them varied.
4. **Generate:** the prompt goes to a provider that must return strict JSON:
   **Groq** (cloud, fast), **local** Qwen2.5-1.5B-Instruct with the LoRA v2 adapter (fine-tuned on a 520-row
   balanced SFT set; slow on CPU), or **demo** (curated seed CSV, offline).
5. **Validate:** schema, topic match, answer among the options, de-duplication.
6. **Return:** questions with explanation, page, section, evidence quote and `verification_status`. `source_only`
   means the automated verifier did not confirm the answer on its own.

On Render, GenQuiz installs `requirements-api.txt` (no torch, so no local model) and keeps its data in `/tmp`, which is
wiped on restart. Academix re-uploads PDFs when needed.

---

## 12. Frontend in detail

Public routes: `/` (landing), `/login`, `/pricing`, `/admissions/apply`. Each role has a shell (`/admin/*`,
`/faculty/*`, `/student/*`) wrapped in `ProtectedRoute`, with a sidebar, a top bar (role-aware search, notification
bell, theme toggle) and lazy-loaded pages.

| Role | Pages |
|---|---|
| Admin | dashboard, users, courses, foundation, timetable, admissions, announcements, finance, analytics, audit logs, calendar, profile |
| Faculty | dashboard, courses, course detail, attendance, QR attendance, assignments, quizzes, quiz attempts, question bank, **AI Studio**, gradebook, results, doubts, mentorship, leave, messages, calendar, profile |
| Student | dashboard, courses, course detail, assignments, quizzes, quiz attempt, results, **AI Tutor**, attendance, QR scanner, fees, doubts, mentorship, messages, calendar, profile |

Notable behaviour:
- **Session:** the access token is kept in memory only. On a 401 the Axios interceptor refreshes once; if that fails,
  the user is signed out.
- **Quiz runner:** timer, autosave, per-student order, and submit on time-out.
- **AI Studio:** generation form with the consent box, live progress and Stop button, the review list with evidence and
  verification badges, the download bar (**Include answer key**, **Word (.docx)**, **PDF**), and the approve dialog.
- **AI Tutor / Explain:** answers with page citations, or an honest refusal.
- **UI/UX pass:** the existing palette and typography kept; skeleton, empty, error and success states; heading order
  and dark-mode contrast fixes; a mobile top bar that fits 390 px; tablet KPI wrapping; Escape closes search and
  dialogs; `ConfirmDialog` for destructive actions. AI screens reuse the same components and tokens.
- **Lighthouse** reports for the landing and login pages are in `docs/ai/` **(tested)**.

---

## 13. Security, privacy and data protection

| Topic | What exists |
|---|---|
| Passwords | bcrypt hashes |
| Sessions | 15-minute access JWT in memory; 7-day opaque refresh token in an HTTP-only cookie, only its hash stored |
| CSRF | Double-submit cookie: `academix_csrf` cookie must match the `X-CSRF-Token` header on changes (login and refresh exempt) |
| Authorisation | `protect` + roles on every route, ownership checks in services; frontend checks never trusted |
| CORS | Explicit origin allow-list with credentials |
| Headers | CSP and hardening headers; `trust proxy` for Render |
| Abuse limits | Global per-IP limit plus a separate AI limit; Redis-backed when configured |
| Input | 1 MB JSON cap, validation in services, multer file limits |
| Files | Cloudinary storage; nothing served from local uploads in production |
| Service-to-service | Shared `GENQUIZ_SERVICE_TOKEN` (≥ 32 characters, constant-time compare); GenQuiz fails closed |
| SSRF | Download allow-list (`AI_ALLOWED_DOWNLOAD_HOSTS`), HTTPS only, no redirects, size cap, PDF check |
| Untrusted documents | Prompt-injection containment, citation enforcement, documents addressed only by SHA-256 id |
| AI privacy | Cloud inference needs institution permission **and** per-request consent; local and demo keep content on the server |
| Answer keys | Never sent to students; downloads with keys are faculty-only and owner-only |
| Audit | `AuditLog` for every change; a request id on every response |
| Secrets | `.env` is git-ignored; `.env.example` holds placeholders; production refuses to start without its required secrets |

Personal data held: names, emails, enrollment, attendance, marks, fee records, messages and uploaded files. There is
no self-service data-export or account-deletion feature (section 22).

Production checks without credentials **(tested, 2026-12-17)**: `/health` 200; protected endpoints 401 `NO_TOKEN`;
a forged token 401 `TOKEN_INVALID`; a wrong login 401 `AUTH_FAILED`; refresh without a cookie 401; a protected POST
without CSRF 403 `CSRF_FAILED`; GenQuiz integration without the token 401 and `/docs` 404.

---

## 14. Configuration reference

All settings are environment variables. Academix reads them in `server/config/env.js` and `server/config/aiConfig.js`
(see `.env.example`).

| Group | Variables (default) |
|---|---|
| Core | `NODE_ENV`, `PORT` (5000), `MONGO_URI` (required in production), `CLIENT_ORIGIN` (required in production, comma-separated) |
| Auth | `JWT_SECRET` (≥ 32 random characters, required in production), `JWT_ACCESS_EXPIRES` (15m), `JWT_REFRESH_EXPIRES` (7d) |
| Files | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (the server exits in production without them) |
| Rate limits | `RATE_LIMIT_PER_MINUTE` (240), `REDIS_URL` (optional) |
| Reminders | `REMINDER_DEFAULT_OFFSETS` (`2880,1440,180,60` minutes), `APP_TIMEZONE` (`Asia/Kolkata`) |
| AI connection | `GENQUIZ_SERVICE_URL` (`http://127.0.0.1:8001`), `GENQUIZ_SERVICE_TOKEN` (≥ 32 characters; **AI is off without it**) |
| AI features | `AI_ASSESSMENT_ENABLED` (true), `AI_TUTOR_ENABLED` (**false**), `AI_ALLOW_CLOUD_INFERENCE` (true), `AI_ALLOWED_PROVIDERS` (`groq,local,demo`), `AI_TUTOR_PROVIDER` (`groq`) |
| AI limits | `AI_ALLOWED_DOWNLOAD_HOSTS` (`res.cloudinary.com`), `AI_MAX_PDF_MB` (20), `AI_MAX_QUESTIONS` (20, hard cap 50), `AI_GENERATION_BATCH_SIZE` (10; ignored below 10 unless the model is qwen), `AI_GENERATION_TIMEOUT_MS` (600000), `AI_MAX_CONCURRENT_JOBS` (2), `AI_RATE_LIMIT_PER_MINUTE` (20), `AI_LOCAL_ACCELERATED` (false) |

GenQuiz: `GENQUIZ_SERVICE_TOKEN` (same value as Academix), `GROQ_API_KEY`, `DEFAULT_PROVIDER=groq`, `GROQ_MODEL`,
`QUIZ_VERIFIER`, `MAX_UPLOAD_MB`, `DATA_DIR`, `UPLOADS_DIR`, `DATABASE_URL`, optionally `OPENAI_API_KEY`.

Generate a secret or service token with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 15. Running it: development

Prerequisites: Node 20, MongoDB (local service or Atlas), Python 3.12 (for AI), a Cloudinary account (for uploads).

```powershell
# Academix: install, then seed demo data (the seeder WIPES the target database: use a dev database only)
cd D:\Academix
npm install
npm --prefix client install
npm run db:seed
```

```powershell
# Terminal 1: GenQuiz integration service (optional, for AI)
cd D:\GenQuiz
$env:GENQUIZ_SERVICE_TOKEN = "<same 64-hex value as Academix .env>"
$env:GROQ_API_KEY = "<your key>"
python -m uvicorn backend.app.integration_main:app --host 127.0.0.1 --port 8001
```

```powershell
# Terminal 2: Academix API on http://localhost:5000
cd D:\Academix
npm run dev
```

```powershell
# Terminal 3: Academix client on http://localhost:5173 (proxies /api to :5000)
cd D:\Academix
npm run client
```

Demo accounts created by the seeder use the password `password123`: `admin@academix.edu`, faculty such as
`john.smith@academix.edu`, and students such as `student1@academix.edu`.

GenQuiz on its own, without Academix: `uvicorn backend.app.main:app --port 8001`.

Checks: `npm test` at the root; `npx tsc -b` and `npm run build` in `client`.

---

## 16. Running it: Docker

- **`Dockerfile`** (multi-stage): stage 1 builds the client on `node:20-alpine` (it copies the root `package*.json`
  first, because `client/package.json` refers to the root package); stage 2 installs production server
  dependencies and copies `server/` and `client/dist`.
- **`docker-compose.yml`**: MongoDB 7, Redis 7 and the API on port 5000. It passes through the Cloudinary variables and
  the optional `GENQUIZ_SERVICE_URL` (default `http://host.docker.internal:8001`), `GENQUIZ_SERVICE_TOKEN` and
  `AI_TUTOR_ENABLED`. Its health check uses busybox `wget` (the Alpine image has no `curl`).

```powershell
cd D:\Academix
docker compose up --build
```

It needs `JWT_SECRET`, `CLIENT_ORIGIN` and the Cloudinary variables in the shell or a `.env` file. The image build
after the 2026-12-17 Docker fixes has **not** been re-run, because Docker was not running on this machine
**(not tested)**. Render does not use the Dockerfile.

---

## 17. Production hosting on Render

| Service | Settings |
|---|---|
| **Academix** `academix-d6jk.onrender.com` | Node web service, free, Singapore. Branch `feature/academix-ai`, auto-deploy on commit. Build `npm run build` (= `npm ci && npm run client:install && npm run client:build`). Start `npm start` (= `node server/server.js`). Health check path **not set**; the app exposes `/health`. |
| **GenQuiz** `genquiz-academix-api.onrender.com` | Python web service from `render.yaml`, free, Oregon. Build `pip install -r requirements-api.txt`. Start `uvicorn backend.app.integration_main:app --host 0.0.0.0 --port $PORT`. Health `/api/system/health`. |
| **MongoDB Atlas** | Managed database |
| **Cloudinary** | File storage and CDN |

The Academix settings were read from the Render dashboard on 2026-12-17; there is no Render config file in the
Academix repository.

Deploying from scratch:
1. Create an Atlas cluster and user, and allow Render's addresses.
2. Create a Cloudinary account and copy its keys.
3. Deploy GenQuiz from `render.yaml`; set `GROQ_API_KEY` and `GENQUIZ_SERVICE_TOKEN`.
4. Deploy Academix; set `NODE_ENV=production`, `MONGO_URI`, `JWT_SECRET`, `CLIENT_ORIGIN`, the Cloudinary keys,
   `GENQUIZ_SERVICE_URL=https://<genquiz>.onrender.com`, the same `GENQUIZ_SERVICE_TOKEN`, and optionally
   `AI_TUTOR_ENABLED=true`.
5. Check `/health`, sign in, and generate a three-question quiz in AI Studio.

Releasing a change: push to `feature/academix-ai`; Render builds and deploys automatically. Recent deploys
**(tested)**: `ccad7b8` live in 1 min 1 s, `4e4d86a` in 55.5 s, `bd33c0e` (Word/PDF download) live, with `/health`
200 on the new instance and the new download controls present in the served bundle.

Free-tier behaviour: services sleep when idle (20–30 s cold start); GenQuiz's disk is wiped on restart (Academix
re-uploads PDFs); a restart fails any AI job in progress.

---

## 18. Testing and continuous integration

Results recorded on this project:

| Suite (run from `D:\Academix` unless noted) | Covers | Result |
|---|---|---|
| `npm test` | 67 unit tests: auth, AI mapping and validation, duplicates, malformed, evidence, SSRF, consent, review safety, shuffle mapping, quiz lifecycle, result summaries, Word/PDF export | **67/67 pass** (2026-12-22) **(tested)** |
| `cd client; npx tsc -b` | Type check | pass at `bd33c0e` **(tested)** |
| `cd client; npm run build` | Production build | pass (2026-12-22) **(tested)** |
| `cd client; npm run lint` | ESLint 9 (flat config) | 0 errors; existing warnings reported, not failing (2026-12-22) **(tested)** |
| `node tests/e2e/questionBank.e2e.js` | Bank CRUD, 409 duplicates, 403s, quiz from bank, shuffled scoring | 15/15 **(tested)** |
| `node tests/e2e/learningLoop.e2e.js` | Topic scores, privacy, class view, nudges, Explain rules | 10/10 on a seeded dev database **(tested)** |
| `node tests/e2e/reminders.e2e.js` | Deadline reminders (own throwaway database) | 19/19 **(tested)** |
| `node tests/e2e/aiWorkflow.e2e.js` | Live AI generation with Groq | 29/32; the 3 failures were the Groq daily quota, not code **(tested)** |
| `node tests/e2e/quizLifecycle.e2e.js` | Live faculty → student → results lifecycle | added with the lifecycle commit `aefb56d` |
| `node tests/eval/generationEval.js` / `compareEval.js` | AI delivery and quality | section 19 |
| GenQuiz `python -m pytest -q -o asyncio_mode=auto backend/tests` | Gateway, guard, evidence check, original backend | 98/98 **(tested)** |
| GenQuiz `python -m pytest -q tests/` | Original GenQuiz suite | 726 pass, 9 failures that predate the integration **(tested)** |

Word/PDF export, checked by hand on a throwaway local database **(tested)**: owner downloads 200 for both formats;
another faculty member, a student and no token are refused (403, 403, 401); bad format 400; a generating draft 400;
the `.docx` opened in Microsoft Word (19 paragraphs, 2 pages); the PDF has the answer key on page 2; leaving out the
key removes that section; an unsaved edit is saved before the download. Not yet tried on production with a faculty
login **(owner action)**.

End-to-end scripts need `MONGO_URI` pointing at a **dev** database. The AI end-to-end script unpublishes (does not
delete) the quizzes it creates.

**CI (`.github/workflows/ci.yml`)** runs on every push and pull request: install → `npm test` → client lint → client build.

**Not covered by automated tests or not hand-tested:** the logged-in production flows (AI Studio connected status,
student quizzes and results, faculty attempts page, the download), the Docker image after the latest fixes, real
payment flows (there is no gateway), load and concurrency on Render, and the tutor at scale.

---

## 19. Measured AI results

Measured on 2026-12-17 with Groq and four course PDFs (CCM Units 1–4). Raw data is in `docs/ai/eval/`.

| Run | Delivered / requested | Complete runs | Average / max time |
|---|---|---|---|
| Before batching (one call per quiz) | 23 / 60 (**38%**) | 0 / 8 | 39 s / 56 s |
| With batching | 44 / 45 (**98%**) | 5 / 6 | 238 s / 612 s |

Those times were on `qwen/qwen3.8-27b`, which Groq caps at 1,000 output tokens per minute. On 2026-12-22 the service
moved to `openai/gpt-oss-120b`: 10 questions from one PDF came back in **3–4 s** from GenQuiz in one call, and
**4–18 s** end to end through Academix (the upper figure when the per-minute token window was already busy). All 10
answer keys in that run were checked against the cited pages by hand. This is a single-run spot check.

PDF audit of the 44 delivered questions: evidence quotes 40 exact, 3 close, 1 not in the PDF; 0 wrong page
references; 1 malformed question and 1 duplicate pair (both now detected); answer keys 42/44 supported by the cited
page, with the owner's sign-off still pending **(owner action)**. An earlier sample of 12 questions had 12/12 keys
checked by hand. The tutor gave 8/8 correct answer-or-refuse behaviours, including the prompt-injection case.

These are small samples, not benchmarks. An evidence quote helps faculty check a question; it does not prove the
question is correct.

---

## 20. Operations, monitoring and rollback

- **Health:** `GET /health` (Academix) and `GET /api/system/health` (GenQuiz).
- **Logs:** the Render dashboard. Every response carries a `requestId`; changes appear in Admin → Audit logs.
- **AI off-switch without a deploy:** unset `GENQUIZ_SERVICE_TOKEN`, or set `AI_ASSESSMENT_ENABLED=false` /
  `AI_TUTOR_ENABLED=false`.
- **Scaling:** the reminder scheduler and AI job runner live in the Express process. Run **one instance**, or move
  them to a queue first.
- **Code rollback:** `main` was not touched by the AI work. Revert one feature with `git revert <sha>`
  (see `git log main..HEAD`), or deploy `main`. On Render, a previous deploy can be redeployed from the dashboard.
- **Data rollback:** these collections can be dropped safely: `aiquizdrafts`, `aimaterialindexes`,
  `questionbankitems`, `weaktopicnudges`, `assignmentreminders`, `reminderlogs`. The new Quiz and Attempt fields are
  optional and ignored by older code.
- **GenQuiz rollback:** remove `integration_main.py` and `integration_guard.py` (and their tests); the original app is
  unchanged.
- **Backups:** Atlas snapshots for MongoDB; Cloudinary holds the original materials.

---

## 21. Decisions that belong to the owner

The engineering work prepared these but did not decide them:

1. **Answer-key sign-off** for the evaluated questions: `docs/ai/eval/MANUAL_REVIEW_after-batching.md`.
2. **Final evaluation re-run** in two halves, each in a fresh Groq quota window (commands in
   `docs/ai/ACADEMIX_AI_INTEGRATION.md`), and a live AI end-to-end re-run when quota allows.
3. **Turning on the AI Tutor in production** (`AI_TUTOR_ENABLED=true`), which sends course passages to Groq.
4. **A paid model key or a GPU host** if more than a few generated quizzes a day are needed.
5. **Render health check path:** setting it to `/health` lets Render catch a broken deploy.
6. **Payment gateway:** finance is records-only until a provider is chosen.
7. **Project licence:** `package.json` says `ISC`; confirm that is intended before publishing.

---

## 22. Known limits

- Only multiple-choice questions are imported (the quiz schema is MCQ-only), and only text PDFs work (no OCR).
- On the Groq free tier a 10-question quiz takes about 5–15 s, but the key allows about 100 requests a day (shared
  with the tutor), and two generations in the same minute can wait up to ~30 s for the token window.
- Duplicate detection is word-based; a paraphrase with different wording and evidence can slip through.
- The tutor answers one question at a time and uses at most five PDFs per course.
- Reminders are in-app only (no email or SMS).
- Background jobs run inside the API process: one instance only, and a restart fails any job in progress.
- Topic scores leave out untagged older questions (`node server/scripts/backfillQuestionBank.js` tags older AI ones).
- Payments are recorded, not processed.
- No self-service data-export or account-deletion feature.
- Free Render services sleep when idle (20–30 s first request).
- Older development scripts and reports were moved to `archive/` (kept for history); this guide supersedes them.

---

## 23. How the project got here

1. **Original ERP** (up to `003b3d3`): the MERN application, then a series of production fixes for Render: static
   SPA serving, CSP, CORS origin parsing, auth hardening, the Socket.IO dependency, PDF download.
2. **Academix AI** (`602caba`): AI Studio and the grounded tutor, connected to GenQuiz through a service-token gateway.
3. **UI/UX sweep and quiz workflow** (`080448f`, `6226ac6`, `f51f34b`): accessible dialogs, dark-mode tokens, quiz
   timer fixes, deadline reminders, the Stop button, long local generations.
4. **Block A, batching** (`e676674`): requested question counts are actually delivered (38% → 98%).
5. **Block B, question bank** (`e00e675`): per-course bank, quizzes from the bank, per-student shuffle.
6. **Block C, learning loop** (`2f6c92a`, `ffbe7f4`): topic scores, Explain on wrong answers, weak-topic nudges and
   class view.
7. **Block D and validation** (`4cde3c9` … `3e12673`): final checks, corrected evaluation figures, the manual review
   sheet, no more fake "page 0", verification badges, no retries on rate limits.
8. **Reliability and release** (`66707f1` … `8ba24ec`): evidence check, malformed and duplicate detection, quota
   display, CORS and audit hardening, automatic PDF re-upload after GenQuiz restarts, a UI/UX pass, and the merge
   of `main`.
9. **Quiz lifecycle** (`aefb56d`, `cf72d40`): fixed the AI publish hang; full student → faculty results with attempt
   counts and individual attempt review.
10. **Release hygiene** (`32cb7b2` … `4e4d86a`): Docker fixes, full documentation, the real Render settings recorded.
11. **Word/PDF download** (`bd33c0e`): faculty download a generated question set, with or without an answer key.

---

## 24. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| The live site takes 20–30 s to load | The free Render service was asleep; wait, it wakes on the first request |
| AI Studio says AI is not configured | `GENQUIZ_SERVICE_TOKEN` or `GENQUIZ_SERVICE_URL` is missing on Academix, or GenQuiz is asleep; check GenQuiz `/api/system/health` |
| GenQuiz answers 503 to everything | Its `GENQUIZ_SERVICE_TOKEN` is missing or shorter than 32 characters (fails closed by design) |
| GenQuiz answers 401 | The two services have different tokens; set the same value on both |
| `AI_RATE_LIMITED` (429) in AI Studio | Groq's free quota is used up; the screen shows when it resets. Questions already made are kept. |
| `AI_CLOUD_CONSENT_REQUIRED` | Tick the consent box, or choose the local or demo provider |
| Generation stops at "failed" after a restart | In-process jobs do not survive a restart; start the generation again |
| Questions marked *Unverified* | The evidence quote was not found in the PDF; check the question by hand before approving |
| No topics or no text from a PDF | The PDF is scanned images; OCR is not supported |
| 403 `CSRF_FAILED` | The `academix_csrf` cookie and `X-CSRF-Token` header do not match; reload the page (use the app's Axios client) |
| CORS error in local development | The client's origin is not in `CLIENT_ORIGIN`; add it (comma-separated) and restart the API |
| API exits at start in production | A required variable is missing (`MONGO_URI`, `JWT_SECRET`, `CLIENT_ORIGIN` or Cloudinary keys) |
| `ECONNREFUSED 127.0.0.1:27017` locally | The local MongoDB service is not running; start it or point `MONGO_URI` at Atlas |
| Vite starts on 5174/5175 instead of 5173 | Another dev server already holds 5173; add the new port to `CLIENT_ORIGIN` |
| Seeded data vanished | `npm run db:seed` wipes the target database; never run it against production |

---

## 25. Glossary

- **BM25:** keyword relevance ranking used to pick PDF passages.
- **CSRF:** cross-site request forgery; blocked here with a double-submit cookie.
- **Draft:** an AI-generated question set waiting for faculty review (`AIQuizDraft`).
- **ERP:** institution management software (here, an educational resource planning system).
- **Evidence:** the PDF quote GenQuiz attaches to a question, checked against the PDF text.
- **GenQuiz:** the separate Python/FastAPI service that generates questions and tutor answers.
- **JWT:** JSON Web Token; the short-lived access token.
- **LoRA:** Low-Rank Adaptation, a light fine-tune applied to the local Qwen2.5-1.5B model.
- **MMR:** Maximal Marginal Relevance, used to keep retrieved passages varied.
- **Nudge:** a one-time practice notification when a topic score is below 40%.
- **RBAC:** role-based access control.
- **Service token:** the shared secret Express sends to GenQuiz in `X-Service-Token`.
- **SSRF:** server-side request forgery; prevented by the PDF download allow-list.
- **TPD / RPD / OTPM:** Groq quotas: tokens per day, requests per day, output tokens per minute.
- **Unverified:** the evidence was not confirmed or the verifier did not confirm the answer; approval needs an extra
  confirmation.
