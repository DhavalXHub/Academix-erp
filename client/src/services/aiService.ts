/**
 * aiService.ts — Academix AI (GenQuiz integration) client.
 * All calls go to the Express gateway (/api/v1/ai); the browser never talks to GenQuiz.
 */
import api, { client } from './api';

export interface AiProvider {
    id: string;
    available: boolean;
    cloud: boolean;
    model: string | null;
    /** Local model without GPU: works but slowly; never the default. */
    slow?: boolean;
    /** Last limits the provider reported to GenQuiz (Groq only); null until a call was made. */
    quota?: AiQuota | null;
}

export interface AiQuota {
    observed: boolean;
    age_s: number | null;
    requests_limit_per_day: number | null;
    requests_remaining_today: number | null;
    requests_reset_s: number | null;
    tokens_limit_per_minute: number | null;
    daily_limit_reached: boolean;
    daily_limit_kind: string | null;
    daily_limit_resets_in_s: number | null;
}

export interface AiStatus {
    configured: boolean;
    assessmentEnabled: boolean;
    tutorEnabled: boolean;
    allowCloud: boolean;
    serviceOnline: boolean;
    maxQuestions: number;
    maxPdfMb?: number;
    generationTimeoutMin?: number;
    providers: AiProvider[];
}

export interface AiMaterial {
    _id: string;
    title: string;
    fileName?: string;
    module?: string;
    indexed: boolean;
    pageCount: number | null;
    topics: string[];
}

export interface AiDraftQuestion {
    questionId: string;
    text: string;
    options: string[];
    correctOptionIndex: number;
    explanation?: string;
    topic?: string;
    difficulty?: string;
    source?: { page: number | null; section: string | null; document: string | null; evidence: string | null; evidenceMatch?: string | null };
    verificationStatus?: string;
    verificationNotes?: string[];
    origin?: 'ai' | 'faculty';
    edited?: boolean;
    issues?: string[];
}

export type DraftStatus = 'generating' | 'ready' | 'failed' | 'approved' | 'discarded';

export interface AiDraft {
    _id: string;
    course: { _id: string; code: string; title: string } | string;
    materialTitle: string;
    params: { topic: string; difficulty: 'easy' | 'medium' | 'hard'; questionCount: number; provider: string; cloudConsent: boolean };
    status: DraftStatus;
    error: string | null;
    questions: AiDraftQuestion[];
    generation?: {
        startedAt?: string | null; finishedAt?: string | null;
        model: string | null; provider: string | null; durationSeconds: number | null;
        requested: number | null; delivered: number | null; duplicates: number | null; notes: string[];
        rounds?: number;
    };
    quiz?: { _id: string; title: string; isActive: boolean } | null;
    createdAt: string;
}

export interface CreateDraftInput {
    courseId: string;
    materialId: string;
    topic: string;
    difficulty: 'easy' | 'medium' | 'hard';
    questionCount: number;
    provider: string;
    cloudConsent: boolean;
}

export interface TutorSource { n: number; page: number | string | null; section: string | null; materialTitle: string; excerpt: string; score: number }
export interface TutorAnswer {
    answer: string;
    mode: 'llm' | 'extractive' | 'refusal';
    insufficientEvidence: boolean;
    citations: number[];
    sources: TutorSource[];
    latencySeconds: number;
}

export const getAiStatus = (token: string) => api.get<AiStatus>('/ai/status', token);

export const listAiMaterials = (token: string, courseId: string) =>
    api.get<{ materials: AiMaterial[] }>(`/ai/courses/${courseId}/materials`, token);

export const getMaterialTopics = (token: string, courseId: string, materialId: string) =>
    api.get<{ pageCount: number; topics: string[] }>(`/ai/courses/${courseId}/materials/${materialId}/topics`, token);

export const createAiDraft = (token: string, input: CreateDraftInput) =>
    api.post<{ draft: AiDraft }>('/ai/drafts', input as unknown as Record<string, unknown>, token);

export const createAiDraftFromFile = async (token: string, input: Omit<CreateDraftInput, 'materialId'>, file: File) => {
    const fd = new FormData();
    Object.entries(input).forEach(([k, v]) => fd.append(k, String(v)));
    fd.append('file', file);
    const res = await client.post('/ai/drafts', fd, { headers: { Authorization: `Bearer ${token}` }, timeout: 120000 });
    return res.data.data as { draft: AiDraft };
};

export type DraftExportFormat = 'pdf' | 'docx';

/** Downloads a question set as a PDF or Word file (faculty owner only). */
export const downloadAiDraft = async (token: string, id: string, format: DraftExportFormat, includeAnswers: boolean) => {
    try {
        const res = await client.get(`/ai/drafts/${id}/export`, {
            params: { format, answers: includeAnswers ? 1 : 0 },
            responseType: 'blob',
            headers: { Authorization: `Bearer ${token}` },
            timeout: 60000,
        });
        const disposition = String(res.headers['content-disposition'] || '');
        const name = /filename="([^"]+)"/.exec(disposition)?.[1] || `question_set.${format}`;
        const url = window.URL.createObjectURL(res.data as Blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
        return name;
    } catch (e: any) {
        // Error bodies arrive as a Blob because of responseType: 'blob'.
        const data = e?.response?.data;
        if (data instanceof Blob) {
            try {
                const parsed = JSON.parse(await data.text());
                throw new Error(parsed?.error?.message || parsed?.message || 'Download failed.');
            } catch (inner: any) {
                if (inner instanceof SyntaxError) throw new Error('Download failed.');
                throw inner;
            }
        }
        throw new Error(e?.message || 'Download failed.');
    }
};

export const listAiDrafts = (token: string, courseId?: string) =>
    api.get<{ drafts: AiDraft[] }>(`/ai/drafts${courseId ? `?courseId=${encodeURIComponent(courseId)}` : ''}`, token);

export const getAiDraft = (token: string, id: string) => api.get<{ draft: AiDraft }>(`/ai/drafts/${id}`, token);

export const saveAiDraftQuestions = (token: string, id: string, questions: AiDraftQuestion[]) =>
    api.put<{ draft: AiDraft }>(`/ai/drafts/${id}/questions`, { questions } as unknown as Record<string, unknown>, token);

export const regenerateAiQuestion = (token: string, id: string, questionId: string) =>
    api.post<{ draft: AiDraft }>(`/ai/drafts/${id}/questions/${questionId}/regenerate`, {}, token, 120000);

export const approveAiDraft = (
    token: string, id: string,
    body: { title: string; description: string; timeLimitMinutes: number; confirmReviewed: boolean; publish?: boolean }
) => api.post<{ quiz: { _id: string; title: string; isActive: boolean } }>(`/ai/drafts/${id}/approve`, body, token, 60000);

export const discardAiDraft = (token: string, id: string) => api.delete(`/ai/drafts/${id}`, token);

export const cancelAiDraft = (token: string, id: string) =>
    api.post<{ draft: AiDraft }>(`/ai/drafts/${id}/cancel`, {}, token);

export const askAiTutor = (token: string, courseId: string, question: string, materialId?: string) =>
    api.post<TutorAnswer>('/ai/tutor/ask', { courseId, question, ...(materialId ? { materialId } : {}) }, token, 120000);
