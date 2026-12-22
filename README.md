# Academix

A college ERP and learning management system with a built-in AI assessment engine. One web app serves
administrators, faculty and students; faculty can turn a course PDF into a reviewed multiple-choice quiz in
seconds, and students can ask an AI tutor questions that are answered from their course material with page
citations.

**Live app:** https://academix-d6jk.onrender.com
**Demo video:** https://youtu.be/NNCnvQNx45E

Demo student login: `student1@academix.edu` / `password123`. The login page also has one-click demo buttons
for each role. The app runs on Render's free tier, so the first request after a quiet spell can take 30–60 s.

![React](https://img.shields.io/badge/React_18-20232a?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite_7-646CFF?logo=vite&logoColor=white)
![Node](https://img.shields.io/badge/Node_20-5FA04E?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-404d59?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-47A248?logo=mongodb&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-010101?logo=socket.io)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)

---

## What it does

| Area | Features |
|---|---|
| **Public site** | Landing and pricing pages, online admission application, login |
| **Admin** | Users; departments, programs, batches, sections and subjects; courses and enrollments; timetable and academic calendar; admissions review; announcements; invoices and payments; analytics; audit log |
| **Faculty** | Courses and rosters; manual and live QR attendance; materials; assignments and grading; quizzes with attempt review; question bank; **AI Studio**; gradebook; doubts; mentorship; leave; messages |
| **Student** | Dashboard; courses and materials; assignments with deadline reminders; quizzes and results; **My Topics**; **AI Tutor**; attendance and QR scanner; fees and PDF receipts; doubts; mentorship; messages |
| **Real time** | Live notifications, desktop notifications, 1:1 messaging with typing indicators, live QR check-in |

## Academix AI

The rule throughout is **the AI drafts, the teacher decides**: nothing generated reaches a student until a faculty
member has reviewed and approved it.

**AI Studio (faculty)**
1. Pick a course, one of its PDFs, a topic, difficulty and number of questions.
2. Academix sends the PDF to the GenQuiz service, which generates multiple-choice questions with an answer key,
   explanation, evidence quote and page number. On Groq's `openai/gpt-oss-120b`, a 10-question set usually takes
   5–15 seconds.
3. Every question is checked automatically: structure and answer key, whether the evidence quote really appears in
   the PDF, self-comparisons and placeholder text, and duplicates.
4. Faculty edit, remove, add or regenerate questions, and can download the set as Word or PDF, with or without an
   answer key.
5. Approving creates an ordinary Academix quiz (draft or published) and copies the questions into the course's
   question bank.

**For students:** options are shuffled per attempt and scored on the server; after submitting, each wrong answer
has an **Explain** button; **My Topics** shows their score per topic and nudges practice on weak ones. The
**AI Tutor** answers questions from the course PDFs only, cites pages, refuses when the material doesn't cover the
question, and is hardened against instructions hidden inside documents.

## Architecture

```
Browser (React + TypeScript)
   │  JWT access token + refresh cookie, CSRF header
   ▼
Express API (Node 20) ── MongoDB (source of truth)
   │  ├─ RBAC + ownership checks on every route        ── Cloudinary (files)
   │  ├─ Socket.IO for notifications, chat, QR check-in
   │  └─ background AI jobs
   │  X-Service-Token
   ▼
GenQuiz (Python, FastAPI) ── Groq (gpt-oss-120b), or a local model
   PDF parsing, question generation, BM25 retrieval for the tutor
```

- The browser only ever talks to Express. GenQuiz is a separate service reached with a shared service token, and
  it still runs on its own as a standalone quiz app.
- Authorization is enforced on the server in three layers: valid JWT, allowed role, and ownership (faculty ↔ their
  courses, students ↔ their enrollments, faculty ↔ their own AI drafts). The frontend route guards are only for
  user experience.
- Uploaded PDFs are fetched through an SSRF-safe downloader (HTTPS only, allow-listed hosts, size cap). Cloud AI
  needs a consent tick per request and can be switched off entirely.

## Tech stack

- **Frontend:** React 18, TypeScript, Vite 7, Tailwind CSS 4, React Router, Recharts, Socket.IO client, lucide icons
- **Backend:** Node 20, Express 4, Mongoose 7, JWT with refresh cookie, CSRF double-submit, Socket.IO, multer,
  Cloudinary, PDFKit
- **AI service:** Python, FastAPI, Groq API (`openai/gpt-oss-120b`), BM25 + MMR retrieval
- **Tooling:** Node test runner, end-to-end scripts, ESLint 9, GitHub Actions CI, Docker, Render

## Run it locally

Prerequisites: Node 20, MongoDB (local or Atlas), and optionally Python 3.12 with the
[GenQuiz](https://github.com/DhavalXHub/GenQuiz) service for the AI features.

```powershell
git clone https://github.com/DhavalXHub/Academix-erp.git
cd Academix-erp
npm install
npm --prefix client install
copy .env.example .env      # then fill in MONGO_URI, JWT_SECRET and Cloudinary keys
npm run db:seed             # demo data; this wipes the target database, so use a dev one
```

```powershell
npm run dev       # API on http://localhost:5000
npm run client    # app on http://localhost:5173 (proxies /api to :5000)
```

Seeded accounts all use the password `password123`: `admin@academix.edu`, `john.smith@academix.edu` (faculty),
`student1@academix.edu` (student).

To enable AI, run the GenQuiz integration service and point Academix at it with `GENQUIZ_SERVICE_URL` and
`GENQUIZ_SERVICE_TOKEN` (the same value on both sides). Section 15 of the guide has the exact commands.

## Tests

```powershell
npm test                          # unit tests (67)
npm --prefix client run lint      # ESLint
npm --prefix client run build     # type check + production build
```

End-to-end scripts in `tests/e2e/` cover the quiz lifecycle, question bank, learning loop, reminders and the live
AI workflow; they need `MONGO_URI` pointing at a dev database. CI runs tests, lint and the build on every push.

## Documentation

- [`docs/ACADEMIX_COMPLETE_GUIDE.md`](docs/ACADEMIX_COMPLETE_GUIDE.md): the full guide (architecture, data model,
  every module, AI pipeline, security, configuration, deployment, testing, measured results, troubleshooting)
- [`docs/ai/ACADEMIX_AI_INTEGRATION.md`](docs/ai/ACADEMIX_AI_INTEGRATION.md): the GenQuiz integration in detail
- [`docs/RBAC_Manual.md`](docs/RBAC_Manual.md): the permission matrix

## Known limits

- Multiple-choice questions only, and only PDFs with a text layer (no OCR).
- On Groq's free tier the key allows about 100 requests a day, shared between AI Studio and the tutor.
- Reminders are in-app, pop-up and desktop notifications; there is no email or SMS.
- Payments are recorded, not processed; no payment gateway is connected.
- Background AI jobs run inside the API process, so the app is designed for a single instance.
