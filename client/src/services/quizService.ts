import api from './api';

export interface Question {
    _id?: string;
    questionId?: string;
    text: string;
    options: string[];
    correctOptionIndex: number;
    marks?: number;
}

export interface Quiz {
    _id: string;
    course: string;
    faculty: string;
    title: string;
    description: string;
    timeLimitMinutes: number;
    isActive: boolean;
    questions: Question[];
    createdAt: string;
}

export interface FacultyAttemptQuestionResult extends QuestionResult {
    correctOptionIndex: number;
}

export interface QuizAttempt {
    _id: string;
    quiz: string | Quiz;
    student: any;
    answers: Record<string, number>;
    score: number;
    startTime: string;
    endTime: string | null;
    totalQuestions?: number;
    maxMarks?: number;
    percentage?: number;
    correctCount?: number;
    incorrectCount?: number;
    unansweredCount?: number;
    submittedAuto?: boolean;
    submissionMode?: 'manual' | 'auto_expired' | 'in_progress';
    timeTakenSeconds?: number | null;
    questionResults?: FacultyAttemptQuestionResult[];
}

// ── Quizzes (Faculty) ───────────────────────────────────────────────────────
export const fetchQuizzes = (token: string, courseId: string): Promise<{ quizzes: Quiz[] }> =>
    api.get(`/quizzes/course/${courseId}`, token);

export const createQuiz = (token: string, data: Partial<Quiz>): Promise<{ quiz: Quiz }> =>
    api.post('/quizzes', data as Record<string, unknown>, token);

export const updateQuiz = (token: string, id: string, data: Partial<Quiz>): Promise<{ quiz: Quiz }> =>
    api.put(`/quizzes/${id}`, data as Record<string, unknown>, token);

export const deleteQuiz = (token: string, id: string): Promise<void> =>
    api.delete(`/quizzes/${id}`, token);

// ── Attempts (Student & Faculty) ───────────────────────────────────────────
/** Returns the attempt and the student's shuffled view of the quiz (no answer key). */
export const startQuiz = (token: string, quizId: string): Promise<{ attempt: QuizAttempt; quiz?: Quiz }> =>
    api.post(`/attempts/${quizId}/start`, {}, token);

export interface QuestionResult {
    number: number;
    questionId: string;
    text: string;
    options: string[];
    selectedIndex: number | null;
    isCorrect: boolean;
    topic?: string;
}

export interface QuizSubmitResult {
    score: number;
    maxMarks?: number;
    totalQuestions: number;
    percentage: number;
    expired?: boolean;
    submittedAuto?: boolean;
    attemptId: string;
    submittedAt: string;
    timeTakenSeconds: number;
    questions: QuestionResult[];
}

export interface QuizReport {
    quiz: { _id: string; title: string; isActive: boolean; timeLimitMinutes: number; totalQuestions: number; maxMarks?: number; course?: { title?: string; code?: string } };
    attempts: QuizAttempt[];
    notAttempted: { _id: string; name: string; email: string }[];
    stats: {
        enrolled: number; submitted: number; inProgress: number; notAttempted: number;
        averageScore: number; averagePercentage: number; highestScore: number; lowestScore: number; passCount: number;
    };
    questionStats: { number: number; text: string; answered: number; correct: number; correctRate: number }[];
}

export const saveQuizAnswers = (token: string, quizId: string, answers: Record<string, number>): Promise<{ savedAt: string; savedCount: number }> =>
    api.patch(`/attempts/${quizId}/answers`, { answers }, token);

export const submitQuiz = (token: string, quizId: string, answers: Record<string, number>, autoSubmit = false): Promise<QuizSubmitResult> =>
    api.post(`/attempts/${quizId}/submit`, { answers, ...(autoSubmit ? { autoSubmit: true } : {}) }, token);

export const fetchMyAttempts = (token: string): Promise<{ attempts: QuizAttempt[] }> =>
    api.get('/attempts/my-attempts', token);

export const fetchQuizAttemptsForFaculty = (token: string, quizId: string): Promise<QuizReport> =>
    api.get(`/attempts/quiz/${quizId}`, token);
