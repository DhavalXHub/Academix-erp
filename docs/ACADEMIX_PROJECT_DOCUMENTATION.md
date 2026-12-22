# Academix — Complete Project Documentation

> College ERP + Learning Management System with an integrated Generative-AI assessment engine (GenQuiz).
> This document describes the whole system from scratch: purpose, architecture, tech stack, data model, every workflow, the AI integration, security, testing, deployment, operations and known limitations.
>
> Last verified: 2026-12-17. Branch: Academix `feature/academix-ai`, GenQuiz `feature/academix-integration`.

---

## Table of contents

1. [What Academix is](#1-what-academix-is)
2. [Repositories and folder structure](#2-repositories-and-folder-structure)
3. [Technology stack](#3-technology-stack)
4. [System architecture](#4-system-architecture)
5. [Users, roles and access control](#5-users-roles-and-access-control)
6. [Authentication and session flow](#6-authentication-and-session-flow)
7. [Data model (MongoDB collections)](#7-data-model-mongodb-collections)
8. [Backend: request pipeline and API](#8-backend-request-pipeline-and-api)
9. [Frontend: structure, routing and UI](#9-frontend-structure-routing-and-ui)
10. [Real-time layer (Socket.IO)](#10-real-time-layer-socketio)
11. [Functional modules and workflows](#11-functional-modules-and-workflows)
12. [Quiz lifecycle (faculty → student → results)](#12-quiz-lifecycle-faculty--student--results)
13. [Academix AI: GenQuiz integration](#13-academix-ai-genquiz-integration)
14. [GenQuiz service internals](#14-genquiz-service-internals)
15. [Security controls](#15-security-controls)
16. [Configuration and environment variables](#16-configuration-and-environment-variables)
17. [Running locally](#17-running-locally)
18. [Testing](#18-testing)
19. [Deployment](#19-deployment)
20. [Operations, monitoring and rollback](#20-operations-monitoring-and-rollback)
21. [Measured AI results](#21-measured-ai-results)
22. [Known limitations and open items](#22-known-limitations-and-open-items)
23. [Glossary](#23-glossary)

---

## 1. What Academix is

Academix is a web-based **Educational Resource Planning (ERP)** platform for colleges. One application serves three roles (Admin, Faculty, Student) and covers:

- **Academic administration:** departments, programs, batches, sections, subjects, courses, enrollments, timetable, academic calendar, admissions.
- **Learning management (LMS):** course materials, assignments and submissions, quizzes, a question bank, gradebook, results, doubts, mentorship.
- **Attendance:** manual marking and live **QR-code attendance**.
- **Finance:** fee invoices, payment records, receipts (PDF), finance dashboards.
- **Communication:** 1:1 messaging, announcements, course announcements, notifications (in-app, live pop-ups, desktop), and deadline reminders.
- **Analytics:** dashboards for each role, built with Recharts.
- **Academix AI (GenQuiz integration):**
  - an **AI Assessment Studio** where faculty generate MCQs from course PDFs, review them and publish them;
  - an **AI Academic Tutor** that gives students cited answers from course PDFs;
  - an **Explain this topic** helper for missed quiz questions.

| | |
|---|---|
| **Live app** | https://academix-d6jk.onrender.com (Render free tier; the first request can take 20–30 s while it wakes up) |
| **Repository** | https://github.com/DhavalXHub/Academix-erp |
| **Demo video** | https://youtu.be/NNCnvQNx45E |

Design principles followed throughout the project:
- Express is the only public backend.
- MongoDB is the single source of truth.
- AI is optional and controlled by feature flags.
- Nothing AI-generated reaches students without faculty approval.

---

## 2. Repositories and folder structure

The system is two independent projects. Each runs on its own.

| Project | Path | Purpose | Branch |
|---|---|---|---|
| **Academix** | `D:\Academix` | MERN ERP/LMS: the product users see | `feature/academix-ai` (pushed to `origin`) |
| **GenQuiz** | `D:\GenQuiz` | Python/FastAPI GenAI quiz engine with its own UI | `feature/academix-integration` |

### Academix

```
Academix/
├── server/                     Express API (CommonJS)
│   ├── server.js               App entry: middleware, routes, static SPA, Socket.IO, reminder scheduler
│   ├── socketServer.js         JWT-authenticated Socket.IO rooms
│   ├── config/                 db.js (Mongo), env.js (startup validation), cloudinary.js, aiConfig.js (AI flags)
│   ├── middleware/             authMiddleware (protect + RBAC), opsMiddleware (CSRF, headers, rate limit, audit,
│   │                           request id, errors), uploadMiddleware (multer), errorHandler
│   ├── routes/                 35 route files (one per module)
│   ├── controllers/            thin HTTP handlers
│   ├── services/               business logic (quiz, attempt, reminder, analytics, …)
│   │   └── ai/                 genquizClient, aiAssessmentService, questionMapper, materialSource
│   ├── models/                 42 Mongoose models
│   ├── utils/                  ApiError, ApiResponse, asyncHandler, cloudinaryUpload, uploadStorage
│   ├── scripts/                backfillQuestionBank.js
│   └── seedERP.js              demo data seeder (WIPES the target DB)
├── client/                     React 18 + TypeScript + Vite + Tailwind 4
│   └── src/
│       ├── App.tsx             routes (lazy-loaded pages per role)
│       ├── contexts/           AuthContext, SocketContext, ThemeContext (light/dark)
│       ├── services/           one Axios service per module (api.ts = interceptors, tokenStore.ts)
│       ├── components/         shared UI (QuizRunner, QuizBuilder, NotificationBell, ExplainPanel, …)
│       ├── pages/admin|faculty|student|common   role pages
│       └── utils/              aiQuestionMeta.ts, receiptPdf.ts, errorHandler.ts
├── tests/                      node:test unit tests; e2e/ live workflow scripts; eval/ AI evaluation
├── docs/                       RBAC manual, roadmap, ai/ (integration, validation, eval data, screenshots)
├── Dockerfile, docker-compose.yml, .github/workflows/ci.yml
└── .env.example
```

### GenQuiz (parts used by Academix)

```
GenQuiz/
├── backend/app/
│   ├── main.py                 original GenQuiz FastAPI app (documents, quizzes, assistant, diagnostic, adaptive, academy)
│   ├── integration_main.py     ASGI gateway for Academix: service-token auth + /api/integration/* routes,
│   │                           then forwards everything else to main.py unchanged
│   ├── integration_guard.py    Groq rate-limit guard (runtime patch, integration process only)
│   ├── api/, services/, schemas/, models.py, database.py, config.py
├── services/ (top level)       pdf_processor, quiz_generator, llm_service, local_model_service, answer_verifier, …
├── models/genquiz_lora_v2/     LoRA adapter (Qwen2.5-1.5B-Instruct base)
├── data/                       SFT datasets (v1/v2, pilot, train/val/test JSONL)
├── frontend/                   GenQuiz's own React UI
├── requirements-api.txt        lean cloud requirements (no torch) used on Render
└── render.yaml                 Render blueprint for the GenQuiz API
```

---

## 3. Technology stack

### Frontend (Academix client)
| Concern | Technology |
|---|---|
| Framework | React 18.3, TypeScript 5.5 |
| Build tool | Vite 7 (code-split lazy pages) |
| Styling | Tailwind CSS 4 (PostCSS), CSS design tokens, light/dark theme |
| Routing | React Router 6 |
| HTTP | Axios with interceptors (access token, CSRF header, silent refresh) |
| Real-time | socket.io-client 4.8 |
| Charts | Recharts 2 |
| Icons | lucide-react |
| QR scanning | jsQR |
| Misc | `@emotion/react` and `@emotion/styled` are listed in `package.json` but not imported anywhere in `client/src` (unused) |

### Backend (Academix API)
| Concern | Technology |
|---|---|
| Runtime | Node.js 20 (`.nvmrc`) |
| Framework | Express 4.18 |
| Database | MongoDB with Mongoose 7 |
| Auth | jsonwebtoken (access JWT), opaque refresh token (hashed in DB) in an HTTP-only cookie, bcryptjs |
| Files | multer → Cloudinary (no local disk storage in production) |
| Real-time | Socket.IO 4.8 |
| PDF generation | pdfkit; QR codes with `qrcode` |
| Rate limiting | in-memory, or Redis when `REDIS_URL` is set |

### AI service (GenQuiz)
| Concern | Technology |
|---|---|
| Framework | Python 3.12, FastAPI, Uvicorn, Pydantic 2 |
| Storage | SQLAlchemy 2 (async) + SQLite (aiosqlite) |
| PDF extraction | PyMuPDF |
| Retrieval | Lexical **BM25** (own implementation) + **MMR** diversity. This is not dense vector RAG. |
| Cloud LLMs | Groq (`qwen/qwen3.8-27b` on Render), OpenAI (optional) |
| Local LLM | Qwen2.5-1.5B-Instruct + LoRA v2 adapter (PEFT, Transformers, bitsandbytes NF4); GPU recommended |
| Offline | "Demo" provider built from a curated seed CSV |

### Infrastructure and tooling
| Concern | Technology |
|---|---|
| Hosting | Render (Academix web service + GenQuiz web service) |
| Database hosting | MongoDB Atlas |
| File storage / CDN | Cloudinary |
| Containers | Dockerfile (multi-stage) + docker-compose (Mongo 7, Redis 7, API) |
| CI | GitHub Actions: install → `npm test` → client build |
| Testing | `node:test`, live e2e scripts, pytest (GenQuiz), Lighthouse, browser checks |

---

## 4. System architecture

```
                         ┌───────────────────────────────────────────────┐
   Browser (React SPA)   │  Academix client (served by Express in prod)  │
                         └──────────────┬────────────────────────────────┘
               HTTPS  JWT (Bearer) + CSRF header + refresh cookie │  WebSocket (JWT)
                                        ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ Express API  (server/server.js)                                                  │
│  requestContext → securityHeaders → rate limit → JSON → cookies → CSRF → audit   │
│  → CORS → /api/v1/<module> routes (protect + RBAC + ownership in services)       │
│  → static SPA + fallback → errorHandler                                          │
│  Socket.IO (user_/role_/course_/qr_session_ rooms)   Reminder scheduler (1 min)  │
│  In-process AI job runner (generation batches, polling state in MongoDB)         │
└───────┬──────────────────────┬─────────────────────────────┬─────────────────────┘
        │ Mongoose             │ HTTPS SDK                    │ HTTPS  X-Service-Token
        ▼                      ▼                              ▼
  MongoDB Atlas          Cloudinary (PDFs,            GenQuiz integration gateway (FastAPI)
  (source of truth)      images, materials)           /api/integration/* + original GenQuiz API
                                                       PyMuPDF → BM25+MMR → Groq | local LoRA | demo
                                                       SQLite (document cache, quizzes)
```

Key architectural decisions:

| Decision | Reason |
|---|---|
| Browser never calls GenQuiz | One place for authentication, RBAC, ownership, consent and rate limiting. GenQuiz trusts only the service token. |
| MongoDB holds all academic data | GenQuiz state (SQLite, uploads) is disposable. Academix re-uploads PDFs from Cloudinary when GenQuiz's disk is wiped. |
| AI data in separate collections | `aiquizdrafts` and `aimaterialindexes` can be dropped without touching quizzes, attempts or results. |
| Approved AI questions become ordinary `Quiz` documents | The existing scoring engine, one-attempt rule and result screens are reused unchanged. |
| Feature flags | With no `GENQUIZ_SERVICE_TOKEN`, Academix behaves exactly as it did before AI was added. |
| Layered backend (routes → controllers → services → models) | Thin HTTP layer; business rules and ownership checks live in services and are unit-tested. |
| API versioning | `/api/v1/*`, plus a legacy `/api/*` alias for the old HTML frontend. |

---

## 5. Users, roles and access control

`User.role` is one of `student`, `faculty`, `admin`. Every profile (Student, Faculty) references the core `User._id`.

| Role | Can do |
|---|---|
| **Admin** | Users (create/edit/deactivate), departments, programs, courses, enrollments, timetable, academic calendar, admissions review, announcements, finance (invoices, payments, revenue), institution analytics, audit logs |
| **Faculty** | Their courses: roster, attendance (manual and QR), materials, assignments and grading, quizzes, question bank, **AI Studio**, gradebook, results, doubts, mentorship, leave requests, messages, class topic analytics |
| **Student** | Dashboard, enrolled courses and materials, assignments (submit, set reminders), quizzes (attempt, results, topic scores, Explain), **AI Tutor**, attendance, QR check-in, fees and receipts, results, doubts, mentorship, messages |

Enforcement happens on three layers:
1. `protect` verifies the access JWT and sets `req.user = { id, role }`.
2. `authorizeRoles(...)` / `authorize(...)` checks the route's allowed roles.
3. **Ownership checks in services**:
   - faculty ↔ `course.primaryFaculty`
   - student ↔ an active `Enrollment`
   - AI draft ↔ `draft.faculty`
   - attempt ↔ `attempt.student`

Frontend `ProtectedRoute` only improves the user experience; it is never trusted as authorization. See `docs/RBAC_Manual.md` for the full matrix.

---

## 6. Authentication and session flow

1. **Login** (`POST /api/v1/auth/login`): bcrypt password check. The server returns:
   - a short-lived **access JWT** (`JWT_ACCESS_EXPIRES`, default 15 min) containing `{ id, role }`;
   - an opaque random **refresh token** (7 days) in an **HTTP-only cookie**. Only its **hash** is stored in `User.refreshTokenHash`.
2. **Requests:** the client keeps the access token in memory (`tokenStore.ts`) and sends `Authorization: Bearer …`.
3. **CSRF:** state-changing requests must send `X-CSRF-Token`, matching the `academix_csrf` cookie (double-submit pattern).
4. **Silent refresh:** on a 401, the Axios interceptor calls `/auth/refresh` once. The refresh token is validated against the stored hash and a new access token is issued. If refresh fails, the user is logged out.
5. **Logout** clears the cookie and the stored hash.
6. **Sockets** authenticate with the same JWT in the handshake.

---

## 7. Data model (MongoDB collections)

Collections are grouped by domain. All use Mongoose schemas in `server/models/`.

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

Important schemas for the assessment flow:

- **Quiz:** course, faculty, title, time limit, `isActive` (published flag), `shuffleQuestions` / `shuffleOptions`, and `questions[]` with `{ questionId, text, options[], correctOptionIndex, topic? }`. Answer keys are never sent to students.
- **QuizAttempt:** quiz, student, start and submit time, answers (stored by **original** option position), `questionOrder` / `optionOrders` (per-student shuffle), score. There is one attempt per student per quiz.
- **QuestionBankItem:** course-scoped reusable question with topic, difficulty, source (AI or manual), page citation and a retired flag.
- **AIQuizDraft:** faculty, course, material, settings (topic, difficulty, count, provider), job status and progress, and questions. Each question has an explanation, `sourcePage`, section, evidence quote, `verificationStatus` and flags. It also stores generation stats. Approved drafts are kept for audit.
- **AIMaterialIndex:** maps a `CourseMaterial` to the GenQuiz document id (SHA-256), page count and detected sections.

---

## 8. Backend: request pipeline and API

### Middleware order (`server/server.js`)
1. `requestContext`: request id (`X-Request-Id`) and timing.
2. `securityHeaders`: CSP and hardening headers.
3. Static `/assets`: immutable cache, 1 year.
4. Rate limiter: `RATE_LIMIT_PER_MINUTE`, default 240 per IP; uses Redis if configured. AI routes have their own `AI_RATE_LIMIT_PER_MINUTE`.
5. `express.json` (1 MB), `urlencoded`, `cookieParser`.
6. `csrfProtection`, `auditLogger` (writes `AuditLog` for mutations).
7. CORS allow-list:
   - `CLIENT_ORIGIN` (comma-separated)
   - `RENDER_EXTERNAL_URL`
   - the production domain
   - `localhost:5173`, and `localhost:${PORT}` in development
8. `/health`, then `/api/v1/*` routes, `/api` 404, then static SPA and the `index.html` fallback.
9. `errorHandler`: uniform `{ success, data, error, requestId }` envelope.

### API modules (`/api/v1/...`)
| Prefix | Purpose |
|---|---|
| `auth` | register, login, refresh, logout, me |
| `users`, `profile` | user management, profiles |
| `admissions` | public application form; admin review |
| `courses`, `foundation`, `enrollments` | course catalog; departments/programs/batches/sections/subjects; enrollments |
| `timetable`, `academic-calendars`, `exams` | schedules and exam events |
| `attendance`, `qr-attendance` | manual attendance; QR sessions and check-in |
| `materials` | course materials (Cloudinary) |
| `assignments`, `submissions` | assignments, submissions, grading |
| `quizzes`, `attempts`, `results`, `marks` | quizzes, attempts, results, marks |
| `question-bank` | per-course bank, quiz-from-bank |
| `insights` | topic scores (student and class), weak topics |
| `ai` | AI status, materials/topics, drafts, approval, tutor ask/explain |
| `billing`, `invoices`, `payments` | finance |
| `analytics` | dashboards |
| `messages`, `notifications`, `reminders` | communication and reminders |
| `announcements`, `course-announcements` | notices |
| `faculty`, `faculty-addons`, `admin`, `audit-logs` | role-specific aggregates and admin tools |

Key AI endpoints (all JWT and RBAC protected):
```
GET    /ai/status                                   feature flags, providers, quota line
GET    /ai/courses/:courseId/materials              PDFs faculty may use
GET    /ai/courses/:courseId/materials/:id/topics   sections detected in the PDF
GET    /ai/drafts            POST /ai/drafts        list / start a generation job
GET    /ai/drafts/:id                               poll job progress and questions
PUT    /ai/drafts/:id/questions                     save edits
POST   /ai/drafts/:id/questions/:qid/regenerate     replace one question
POST   /ai/drafts/:id/approve                       create Quiz (optionally publish) + bank items
POST   /ai/drafts/:id/cancel   DELETE /ai/drafts/:id
POST   /ai/tutor/ask           POST /ai/tutor/explain
```

Quiz and attempt endpoints:
```
GET  /quizzes/course/:courseId   POST /quizzes   PUT /quizzes/:id   DELETE /quizzes/:id
POST /attempts/:id/start   PATCH /attempts/:id/answers   POST /attempts/:id/submit
GET  /attempts/my-attempts   GET /attempts/quiz/:quizId (faculty)
GET  /question-bank/courses/:courseId   POST …/items   POST …/quizzes   PUT /items/:id   PATCH /items/:id/retire
```

---

## 9. Frontend: structure, routing and UI

- **Public routes:** `/` (landing), `/login`, `/pricing`, `/admissions/apply`.
- **Role shells:** `/admin/*`, `/faculty/*`, `/student/*`, each wrapped in `ProtectedRoute` and a layout with a sidebar, a TopBar (role-aware search, notification bell, theme toggle) and lazy-loaded pages.

| Role | Pages |
|---|---|
| Admin | dashboard, users, courses, foundation, timetable, admissions, announcements, finance, analytics, audit-logs, calendar, profile |
| Faculty | dashboard, courses, course detail, attendance, qr-attendance, assignments, quizzes, quiz attempts, **question-bank**, **ai-studio**, gradebook, results, doubts, mentorship, leaves, messages, calendar, profile |
| Student | dashboard, courses, course detail, assignments, quizzes, quiz attempt, results, **ai-tutor**, attendance, QR scanner, fees, doubts, mentorship, messages, calendar, profile |

UI standards applied in the UI/UX pass:
- Existing palette and typography kept, with light and dark themes.
- Skeleton loading, empty, error and success states.
- Correct heading order and dark-mode contrast fixes.
- A mobile TopBar that fits 390 px.
- Tablet KPI wrapping.
- Keyboard support: Escape closes search and dialogs; `ConfirmDialog` is used for destructive actions.
- AI screens use the same components and tokens as the rest of the app.

---

## 10. Real-time layer (Socket.IO)

`server/socketServer.js` authenticates every socket with the JWT. Clients join these rooms:

| Room | Joined by | Used for |
|---|---|---|
| `user_<id>` | `connectUser` | personal notifications, messages, reminders, typing indicators |
| `role_<role>` | `connectUser` | role-wide broadcasts |
| `course_<id>` | `joinCourse` (only if enrolled or teaching) | course announcements, quiz publish events |
| `qr_session_<id>` | `joinQRSession` | live QR attendance updates |

The client's `SocketContext` turns events into bell updates, toasts (`NotificationToaster`) and, with permission, browser desktop notifications.

---

## 11. Functional modules and workflows

### Admissions
A public form (`/admissions/apply`) creates an `AdmissionApplication`. Admins review, accept or reject it and provision the student account.

### Academic setup (Admin)
Departments → Programs → Batches → Sections → Subjects → Courses (with `primaryFaculty`) → Enrollments → Timetable and Academic calendar.

### Attendance
- **Manual:** faculty mark present or absent per session (`AttendanceMarkingForm`). Students see percentages per subject.
- **QR:** faculty start a `QRSession` for a set number of minutes; its QR code carries a signed, time-limited token (session, course, faculty, expiry). Students scan it in `StudentQRScannerPage` (jsQR) and are checked in. The faculty screen updates live through `qr_session_<id>`.

### Materials
Faculty upload PDFs and other files. multer receives them, Cloudinary stores them, and a `CourseMaterial` record is created. Enrolled students view and download them. PDFs also feed the AI features.

### Assignments and deadline reminders
1. Faculty create assignments with deadlines. Students submit; faculty grade and give feedback.
2. A reminder scheduler runs every minute and reminds students **until they submit**.
   - Defaults: 2 days, 24 h, 3 h and 1 h before the deadline (`REMINDER_DEFAULT_OFFSETS`).
   - Students can set their own times per task, revert to the defaults, or turn reminders off.
   - Reminders arrive as bell notifications, live pop-ups and desktop notifications. There is no email or SMS.

### Question bank
- Each course has a reusable bank: AI-approved questions are added automatically, and faculty add their own.
- Faculty can edit or retire items and build a new quiz by topic and difficulty.
- Duplicates are rejected with HTTP 409.

### Learning loop (topic insights)
- Students see their score per topic (**My Topics**).
- A topic below 40% triggers one practice nudge (`WeakTopicNudge`).
- Faculty see class scores per topic and can build a practice quiz on weak topics in one click.

### Gradebook, marks and results
Faculty manage marks and exam results. Students see results; admins and faculty use results management.

### Finance
- Admins create invoices and record payments (transaction id and method).
- Students see dues and payment history, and download PDF receipts (`receiptPdf.ts`).
- Payments are **records only**: no live payment gateway is connected.

### Communication
1:1 messaging with typing indicators, institution announcements, course announcements, doubts (student → faculty), mentorship meetings and notes, and leave requests.

### Analytics
Role dashboards cover attendance trends, assignment completion, quiz score distributions, revenue and active users.

### Audit
Mutating requests are logged to `AuditLog` (user, action, path, IP, user agent, request id). Admins view them at `/admin/audit-logs`.

---

## 12. Quiz lifecycle (faculty → student → results)

```
Faculty                           Express                                   Student
───────                           ───────                                   ───────
Build quiz (manual / bank / AI) ─► Quiz { isActive:false }
Publish ────────────────────────► isActive:true, notify course_<id> ───────► sees quiz
                                                                           Start ─► attempt created,
                                                                                    per-student question/option order
                                  autosave PATCH /answers ◄──────────────── answers (timer)
                                  submit: score by original positions ◄──── Submit (or time-out)
Attempts page: counts, per-student ◄ results, topic scores, nudges ───────► instant result; wrong answers
individual attempt review                                                   marked; "Explain this topic"
```

Rules:
- **One attempt** per student per quiz.
- The server scores the attempt; answer keys are never sent to the browser.
- Students see which answers were right or wrong, but **not the correct options**, so keys don't spread to classmates.
- Shuffling never reorders options such as "All of the above".
- Answers are stored by original position, so reports and rollback stay valid.
- Faculty see attempt counts and can open each student's attempt.

---

## 13. Academix AI: GenQuiz integration

### 13.1 AI Assessment Studio (faculty)
1. **Choose inputs:** a course (only courses where the faculty member is `primaryFaculty`), a PDF material, a topic (sections detected from the PDF), difficulty, question count (≤ `AI_MAX_QUESTIONS`) and a provider (Groq, local or demo).
2. **Consent:** cloud providers need a per-request consent checkbox. Without it the server returns `AI_CLOUD_CONSENT_REQUIRED`. `AI_ALLOW_CLOUD_INFERENCE=false` disables cloud entirely.
3. **Material transfer:** Express downloads the PDF from Cloudinary using an SSRF-safe fetcher:
   - HTTPS only, allow-listed hosts, no redirects or credentials;
   - a streamed size cap and a `%PDF` magic-byte check.

   Express then uploads it to GenQuiz and records the SHA-256 id in `AIMaterialIndex`. If GenQuiz restarted and lost the file, it is re-uploaded automatically.
4. **Background job:** questions are requested in batches (`AI_GENERATION_BATCH_SIZE`, default 3, sized to Groq's measured 1,000 output tokens per minute) and topped up with GenQuiz's `continue` endpoint.
   - The UI polls every 2.5 s and shows "X of N ready · batch K".
   - Faculty can **Stop generation** at any time.
   - Stale jobs (after a restart or timeout) are marked failed.
   - Each faculty member is limited to `AI_MAX_CONCURRENT_JOBS` jobs.
5. **Automatic checks on every question** (`questionMapper`, plus GenQuiz's evidence check):
   - **Structure:** 2–6 distinct non-empty options, a valid answer key (formatting repaired, prose rejected), and text length.
   - **Evidence:** the quote must appear in the PDF (exact, or ≥80% word-trigram match on one page; no LLM call). A missing quote makes the question *Unverified*; a quote found on another page corrects the page.
   - **Malformed:** a term compared with itself, or placeholder wording, blocks approval.
   - **Duplicates:** exact, reworded stems, or the same answer backed by the same evidence.
   - **Page references:** a missing page stays null and is never shown as "page 0".
6. **Review:** faculty edit the text, options, key and explanation; remove, add or regenerate individual questions; and see each question's verification status, evidence quote and page.
7. **Approve:**
   - Faculty must tick "I reviewed every question", plus an extra confirmation if any question is unverified.
   - Approval is atomic: a double-click cannot create two quizzes.
   - It creates a normal `Quiz` through `quizService.createQuiz`, either unpublished or **Approve & publish** (students are notified at once).
   - Every approved question is saved to the Question Bank.

### 13.2 AI Academic Tutor (students; off by default, `AI_TUTOR_ENABLED`)
- A student asks a question about an enrolled course. Express checks the active enrollment and sends the course's 5 most recent or pinned PDFs (SHA-256 ids only) to GenQuiz `/api/integration/tutor/ask`.
- GenQuiz retrieves passages with BM25 + MMR and answers **only from them**, with page citations.
- It refuses when the evidence is insufficient. An answer whose citations do not point at retrieved passages is replaced by a refusal.
- Prompt-injection defence: passages are wrapped in delimiters with tag-like text neutralised, and the system prompt forbids following instructions embedded in documents.
- `AI_TUTOR_PROVIDER` can be `groq`, `openai`, `local` or `extractive` (no LLM: returns cited passages).

### 13.3 Explain this topic
After submitting, each wrong answer has **Explain**, a grounded tutor answer about the concept with page citations. If the daily LLM quota is used up, it falls back to the cited passages.

### 13.4 Rate-limit handling (Groq free tier)
- **Measured limits:** 100 requests/day, 200k tokens/day, 8k tokens/minute, 1k output tokens/minute.
- **Academix side:** a rate-limit error becomes `AI_RATE_LIMITED` (HTTP 429) with **no retry**. Questions already generated are kept.
- **GenQuiz side** (`integration_guard.py`):
  - SDK hidden retries are disabled.
  - Daily limits fail at once, and later calls skip Groq until the reset.
  - Per-minute limits wait as long as Groq says (≤ 65 s) and retry once.
  - Calls are paced using the `x-ratelimit-*` headers.
- AI Studio shows "N of 100 requests left today", or when the limit resets.

---

## 14. GenQuiz service internals

GenQuiz is a standalone GenAI assessment platform. It has its own API (`backend.app.main:app`) and UI, plus quiz, diagnostic, adaptive and assistant features. Academix uses it through the **integration gateway**.

| Path | Behaviour |
|---|---|
| `/api/system/health` | public health check |
| `/api/integration/providers` | available providers and the Groq quota snapshot |
| `/api/integration/tutor/ask` | grounded tutor |
| `/api/integration/evidence/check` | verifies evidence quotes against the PDF text |
| everything else (`/api/documents`, `/api/quizzes`, `…/continue`, …) | forwarded to the original GenQuiz app, unchanged |

All `/api/*` routes except health require `X-Service-Token`, compared in constant time. The gateway **fails closed (503)** if the token is missing or shorter than 32 characters. Swagger and OpenAPI are hidden.

**Generation pipeline**
1. **Extract:** PyMuPDF reads text and pages and detects sections.
2. **Chunk:** the text is split into page-aware chunks.
3. **Retrieve:** BM25 scores chunks against the topic, and MMR keeps them diverse.
4. **Generate:** the prompt goes to a provider, which returns strict JSON:
   - **Groq** (cloud, fast);
   - **local** Qwen2.5-1.5B-Instruct with the LoRA v2 adapter (fine-tuned on a 520-row balanced SFT set; slow on CPU);
   - **demo** (curated seed CSV, offline).
5. **Validate:** schema, topic match, answer present in the options, and de-duplication.
6. **Return:** questions with explanation, page, section, evidence quote and `verification_status`. `source_only` means the automated verifier did not independently confirm the answer.

On Render, GenQuiz uses `requirements-api.txt` (no torch) and stores data under `/tmp` (ephemeral). Academix re-uploads PDFs as needed.

---

## 15. Security controls

| Area | Control |
|---|---|
| Authentication | Short-lived JWT, hashed refresh token in an HTTP-only cookie, bcrypt passwords |
| Authorization | `protect` + RBAC on every route; ownership checks in services; frontend checks never trusted |
| CSRF | Double-submit cookie (`academix_csrf` ↔ `X-CSRF-Token`) |
| CORS | Explicit origin allow-list, credentials enabled |
| Headers | Security headers middleware; `trust proxy` for Render |
| Rate limiting | Global per-IP limit plus a separate AI limit; Redis-backed when available |
| Input | JSON body cap of 1 MB; validation in services; multer file limits |
| Files | Cloudinary storage; no local upload serving in production |
| Service-to-service | Shared `GENQUIZ_SERVICE_TOKEN` (≥ 32 chars, constant-time compared); GenQuiz fails closed |
| SSRF | Material download allow-list (`AI_ALLOWED_DOWNLOAD_HOSTS`), HTTPS only, no redirects, size cap, PDF magic check |
| Untrusted documents | Prompt-injection containment, citation enforcement, SHA-256-only document ids (no path input) |
| Privacy | Cloud inference needs institution permission **and** per-request consent; local and demo providers keep content on the server |
| Audit | `AuditLog` for mutations; request ids on every response |
| Secrets | `.env` git-ignored; `.env.example` holds placeholders only; production refuses to start without its required secrets |

---

## 16. Configuration and environment variables

### Academix (`.env`, see `.env.example`)
| Variable | Required | Purpose |
|---|---|---|
| `NODE_ENV` | yes | `production` or `development` |
| `PORT` | | default 5000 |
| `MONGO_URI` | **prod** | MongoDB connection |
| `JWT_SECRET` | **prod** | ≥ 32 random characters |
| `JWT_ACCESS_EXPIRES` / `JWT_REFRESH_EXPIRES` | | default 15m / 7d |
| `CLIENT_ORIGIN` | **prod** | CORS origins, comma-separated |
| `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET` | **prod** | file storage; the server exits in production without them |
| `RATE_LIMIT_PER_MINUTE` | | default 240 |
| `REDIS_URL` | | optional rate-limit store |
| `REMINDER_DEFAULT_OFFSETS`, `APP_TIMEZONE` | | reminders (default `2880,1440,180,60`, `Asia/Kolkata`) |
| `GENQUIZ_SERVICE_URL` | AI | GenQuiz base URL |
| `GENQUIZ_SERVICE_TOKEN` | AI | ≥ 32 characters; **AI is off without it** |
| `AI_ASSESSMENT_ENABLED` | | default true (when the token is set) |
| `AI_TUTOR_ENABLED` | | default **false** |
| `AI_ALLOW_CLOUD_INFERENCE` | | default true |
| `AI_ALLOWED_PROVIDERS` | | default `groq,local,demo` |
| `AI_TUTOR_PROVIDER` | | `groq`, `openai`, `local` or `extractive` |
| `AI_ALLOWED_DOWNLOAD_HOSTS` | | default `res.cloudinary.com` |
| `AI_MAX_PDF_MB`, `AI_MAX_QUESTIONS` | | 20, 20 (hard cap 50) |
| `AI_GENERATION_BATCH_SIZE` | | default 3 |
| `AI_GENERATION_TIMEOUT_MS` | | default 600000 |
| `AI_MAX_CONCURRENT_JOBS`, `AI_RATE_LIMIT_PER_MINUTE` | | 2, 20 |
| `AI_LOCAL_ACCELERATED` | | true only when GenQuiz's local model has a GPU |

### GenQuiz
`GENQUIZ_SERVICE_TOKEN` (the same value as Academix), `GROQ_API_KEY`, `DEFAULT_PROVIDER=groq`, `GROQ_MODEL`, `QUIZ_VERIFIER`, `MAX_UPLOAD_MB`, `DATA_DIR`, `UPLOADS_DIR`, `DATABASE_URL`, and optionally `OPENAI_API_KEY`.

Generate a token or secret with:
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 17. Running locally

**Prerequisites:** Node 20, MongoDB (local or Atlas), Python 3.12 (for AI), and a Cloudinary account (for uploads).

```powershell
# Academix — install and seed demo data (the seeder WIPES the target DB: dev only)
cd D:\Academix
npm install
npm --prefix client install
npm run db:seed
```

```powershell
# Terminal 1 — GenQuiz integration service (optional, for AI)
cd D:\GenQuiz
$env:GENQUIZ_SERVICE_TOKEN = "<same 64-hex value as Academix .env>"
$env:GROQ_API_KEY = "<your key>"
python -m uvicorn backend.app.integration_main:app --host 127.0.0.1 --port 8001
```

```powershell
# Terminal 2 — Academix API (http://localhost:5000)
cd D:\Academix
npm run dev
```

```powershell
# Terminal 3 — Academix client (http://localhost:5173, proxies /api to :5000)
cd D:\Academix
npm run client
```

Demo accounts created by the seeder (password `password123`): `admin@academix.edu`, faculty such as `john.smith@academix.edu`, and students such as `student1@academix.edu`.

To run with Docker instead:
```powershell
cd D:\Academix
docker compose up --build
```
This starts Mongo 7, Redis 7 and the API on port 5000. It needs `JWT_SECRET`, `CLIENT_ORIGIN` and the Cloudinary variables in the shell or a `.env` file.

GenQuiz on its own (without Academix): `uvicorn backend.app.main:app --port 8001`.

---

## 18. Testing

| Command (from `D:\Academix` unless noted) | Covers | Last result |
|---|---|---|
| `npm test` | 56 unit tests: auth service, AI mapping/validation/duplicates/malformed/evidence/SSRF/consent, review safety, shuffle mapping, quiz lifecycle, result summaries | **56/56 pass** (2026-12-17) |
| `cd client; npx tsc -b` | TypeScript type check | **pass** |
| `cd client; npm run build` | Production build | **pass** |
| `node tests/e2e/quizLifecycle.e2e.js` | Live faculty → student → results lifecycle | added by owner's lifecycle commit |
| `node tests/e2e/questionBank.e2e.js` | Bank CRUD, 409 duplicates, 403s, quiz from bank, shuffled scoring | 15/15 |
| `node tests/e2e/learningLoop.e2e.js` | Topic scores, privacy, class view, nudges, Explain rules | 10/10 on seeded dev DB |
| `node tests/e2e/reminders.e2e.js` | Deadline reminders (own throwaway DB) | 19/19 |
| `node tests/e2e/aiWorkflow.e2e.js` | Live AI generation with Groq | 29/32 (3 failures were Groq daily quota, not code) |
| `node tests/eval/generationEval.js` / `compareEval.js` | AI delivery and quality evaluation | see §21 |
| GenQuiz: `python -m pytest -q -o asyncio_mode=auto backend/tests` | Gateway, guard, evidence check, original backend | 98/98 |
| GenQuiz: `python -m pytest -q tests/` | GenQuiz original suite | 726 pass, 9 pre-existing failures |

e2e scripts need `MONGO_URI` pointing at a **dev** database. The AI e2e test unpublishes (does not delete) the quizzes it creates.

CI (`.github/workflows/ci.yml`) runs on every push and PR: install → `npm test` → client build.

---

## 19. Deployment

### Production topology (Render)
| Service | Type | Build | Start | Health |
|---|---|---|---|---|
| **Academix** (`academix-d6jk.onrender.com`) | Node web service (free, Singapore); deploys branch `feature/academix-ai`, auto-deploy on commit | `npm run build` (= `npm ci && npm run client:install && npm run client:build`) | `npm start` (= `node server/server.js`) | Render health check path **not set**; the app exposes `/health` |
| **GenQuiz** (`genquiz-academix-api`, `render.yaml`) | Python web service (free, Oregon) | `pip install -r requirements-api.txt` | `uvicorn backend.app.integration_main:app --host 0.0.0.0 --port $PORT` | `/api/system/health` |
| **MongoDB Atlas** | managed DB | | | |
| **Cloudinary** | file storage/CDN | | | |

Academix settings above were read from the Render dashboard on 2026-12-17 (there is no Render config file in the Academix repo). Render does **not** use the `Dockerfile`. Recommended: set the Render health check path to `/health` so Render can detect a failed deploy.

Steps:
1. Create an Atlas cluster and user; allow Render's IPs.
2. Create a Cloudinary account and copy its keys.
3. Deploy GenQuiz from `render.yaml`. Set `GROQ_API_KEY` and `GENQUIZ_SERVICE_TOKEN` (both `sync: false`).
4. Deploy Academix. Set:
   - `NODE_ENV=production`, `MONGO_URI`, `JWT_SECRET`, `CLIENT_ORIGIN`
   - the Cloudinary keys
   - `GENQUIZ_SERVICE_URL=https://<genquiz>.onrender.com`
   - the same `GENQUIZ_SERVICE_TOKEN`
   - optionally `AI_TUTOR_ENABLED=true`
5. Verify `/health`, log in, then generate a 3-question quiz in AI Studio.

Express serves the built SPA from `client/dist` with an `index.html` fallback, so one Render service hosts both the UI and the API.

**Free-tier behaviour:**
- Services sleep when idle (20–30 s cold start).
- GenQuiz's disk is ephemeral; Academix re-uploads PDFs from Cloudinary automatically.
- A restart fails any in-flight AI generation jobs.

**Live check (2026-12-17):** `/health` returned 200 (`environment: production`), the SPA returned 200, and `/api/v1/ai/status` without a token returned 401 as expected.

### Docker
`Dockerfile`:
- Stage 1 builds the client on node:20-alpine.
- Stage 2 installs production server dependencies and copies `server/` and `client/dist`.

`docker-compose.yml` adds Mongo 7 and Redis 7. It passes the Cloudinary and optional GenQuiz variables, and its health check uses busybox `wget`.

---

## 20. Operations, monitoring and rollback

- **Health:** `GET /health` (Academix) and `GET /api/system/health` (GenQuiz).
- **Logs:** Render dashboard. Every response carries `requestId` for tracing. Mutations appear in Admin → Audit logs.
- **AI kill switch:** to disable AI without a deploy, unset `GENQUIZ_SERVICE_TOKEN`, or set `AI_ASSESSMENT_ENABLED=false` / `AI_TUTOR_ENABLED=false`.
- **Scaling caveat:** the reminder scheduler and AI job runner live in the Express process. Run a **single instance**, or move them to a queue before scaling out.
- **Rollback (code):** `main` is untouched by the AI work. `git checkout main`, or `git revert <sha>` per feature commit (`git log main..HEAD`).
- **Rollback (data):** the new collections can be dropped safely: `aiquizdrafts`, `aimaterialindexes`, `questionbankitems`, `weaktopicnudges`, `assignmentreminders`, `reminderlogs`. The new Quiz and Attempt fields are optional and ignored by older code.
- **GenQuiz rollback:** remove `integration_main.py` and `integration_guard.py` (and their tests). The original app is unchanged.
- **Backups:** use Atlas snapshots for MongoDB. Cloudinary holds the original materials.

---

## 21. Measured AI results

Measured on 2026-12-17 with Groq and 4 course PDFs (CCM Units 1–4). Raw data is in `docs/ai/eval/`.

| Run | Delivered / requested | Complete runs | Avg / max time |
|---|---|---|---|
| Baseline (one call per quiz) | 23 / 60 (**38%**) | 0 / 8 | 39 s / 56 s |
| With batching | 44 / 45 (**98%**) | 5 / 6 | 238 s / 612 s |

PDF audit of the 44 delivered questions:
- **Evidence quotes:** 40 exact, 3 close, 1 not in the PDF.
- **Page references:** 0 wrong.
- **Defects:** 1 malformed question, and 1 duplicate pair (now detected).
- **Answer keys:** 42/44 supported by the cited page; owner sign-off is still pending.

An earlier small sample of 12 questions had 12/12 answer keys manually verified. The tutor gave 8/8 correct answer-or-refuse behaviours, including the prompt-injection case.

These are small-sample measurements, not benchmarks. Evidence quotes help faculty verify questions; they do not prove a question is correct.

---

## 22. Known limitations and open items

**Product limitations**
- Only MCQs are imported (the quiz schema is MCQ-only), and only text PDFs are supported (no OCR).
- On the Groq free tier, a 10-question quiz takes minutes, and only a few fit in a day. A paid key, or the local model on a GPU, removes this.
- Duplicate detection is word-based; paraphrases with different wording and evidence can slip through.
- Explain can make the correct answer easy to work out, so it is only available after submission.
- The tutor is single-turn and limited to 5 PDFs per course.
- Reminders are in-app only.
- Background jobs run in-process (single instance; a restart fails in-flight jobs).
- Topic scores exclude untagged legacy questions. `node server/scripts/backfillQuestionBank.js` tags older AI questions.
- Payments are recorded only; no payment gateway is connected.

**Engineering items**
- `npm run lint` fails: ESLint 9 is installed without `eslint.config.js` or `typescript-eslint`. Type check and build pass.
- `client/package.json` contains an accidental self-dependency, `"academix": "file:.."`. It is harmless on Render and handled in the Dockerfile; removing it is a small clean-up.
- The Docker image build was not re-run after the 2026-12-17 Dockerfile and compose fixes, because Docker was not running locally.
- Some development scripts and old reports remain in the repo root (`test_*.js`, `run*.bat`, several `DEPLOYMENT_*.md`); this document supersedes the older ones.

**Owner actions still open**
1. Manual answer-key review: `docs/ai/eval/MANUAL_REVIEW_after-batching.md`.
2. Final evaluation re-run in two halves, each in a fresh Groq quota window (commands in `docs/ai/ACADEMIX_AI_INTEGRATION.md`).
3. A live AI e2e re-run when quota is available.
4. GenQuiz pre-existing test failures:
   - Streamlit 1.49 `altair_chart(width=)`;
   - mismatch between the uncommitted `answer_verifier.py` and its tests.

---

## 23. Glossary

| Term | Meaning |
|---|---|
| **ERP** | Educational Resource Planning: institution management software |
| **RBAC** | Role-based access control |
| **Draft** | An AI-generated question set awaiting faculty review (`AIQuizDraft`) |
| **Evidence** | The PDF quote GenQuiz attaches to a question; checked against the PDF text |
| **Unverified** | The evidence was not confirmed, or the automated verifier did not confirm the answer; approving needs extra confirmation |
| **BM25 / MMR** | Lexical relevance ranking / Maximal Marginal Relevance (diversity) for passage selection |
| **LoRA** | Low-Rank Adaptation, a parameter-efficient fine-tune applied to the local Qwen2.5-1.5B model |
| **TPD / RPD / OTPM** | Groq quotas: tokens per day / requests per day / output tokens per minute |
| **Service token** | Shared secret Express sends to GenQuiz in `X-Service-Token` |
| **Nudge** | A one-time practice notification when a student's topic score is below 40% |
