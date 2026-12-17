import api from './api';
import type { Quiz } from './quizService';

export type BankDifficulty = 'easy' | 'medium' | 'hard' | '';

export interface BankItem {
    _id: string;
    course: string;
    text: string;
    options: string[];
    correctOptionIndex: number;
    explanation: string;
    topic: string;
    difficulty: BankDifficulty;
    source?: { page: number | null; section: string | null; document: string | null };
    origin: 'ai' | 'faculty';
    retired: boolean;
    timesUsed: number;
    createdAt: string;
}

export interface BankFacets {
    total: number;
    topics: { name: string; count: number }[];
    difficulties: { easy: number; medium: number; hard: number; unset: number };
}

export interface BankQuestionInput {
    text: string;
    options: string[];
    correctOptionIndex: number;
    explanation?: string;
    topic?: string;
    difficulty?: BankDifficulty;
}

export const fetchBank = (token: string, courseId: string, includeRetired = false) =>
    api.get<{ items: BankItem[]; facets: BankFacets }>(
        `/question-bank/courses/${courseId}${includeRetired ? '?includeRetired=true' : ''}`, token);

export const addBankQuestion = (token: string, courseId: string, q: BankQuestionInput) =>
    api.post<{ item: BankItem }>(`/question-bank/courses/${courseId}/items`, { ...q }, token);

export const updateBankQuestion = (token: string, id: string, q: BankQuestionInput) =>
    api.put<{ item: BankItem }>(`/question-bank/items/${id}`, { ...q }, token);

export const setBankQuestionRetired = (token: string, id: string, retired: boolean) =>
    api.patch<{ item: BankItem }>(`/question-bank/items/${id}/retire`, { retired }, token);

export const createQuizFromBank = (token: string, courseId: string, body: {
    itemIds: string[]; title: string; timeLimitMinutes: number; description?: string; publish: boolean; shuffle: boolean;
}) => api.post<{ quiz: Quiz }>(`/question-bank/courses/${courseId}/quizzes`, body, token);
