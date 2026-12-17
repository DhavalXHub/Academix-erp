import api from './api';
import type { TutorAnswer } from './aiService';

export interface TopicScore {
    topic: string;
    correct: number;
    total: number;
    percent: number;
    weak: boolean;
    students?: number;
    weakStudents?: number;
}

export interface MyTopics {
    weakPercent: number;
    courses: { courseId: string; code: string; title: string; quizzesTaken: number; topics: TopicScore[]; untagged: number }[];
}

export interface ClassTopics {
    weakPercent: number;
    students: number;
    attempts: number;
    untagged: number;
    topics: TopicScore[];
}

export type ExplainAnswer = TutorAnswer & { topic: string; fallback?: boolean; fallbackReason?: string };

export const fetchMyTopics = (token: string) => api.get<MyTopics>('/insights/me/topics', token);

export const fetchClassTopics = (token: string, courseId: string) =>
    api.get<ClassTopics>(`/insights/courses/${courseId}/topics`, token);

export const explainQuestion = (token: string, quizId: string, questionId: string) =>
    api.post<ExplainAnswer>('/ai/tutor/explain', { quizId, questionId }, token);
