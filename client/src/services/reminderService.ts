import api from './api';
import type { AssignmentCategory } from './lmsService';

export interface ReminderSlot {
    offsetMinutes: number;
    label: string;
    at: string;
    status: 'scheduled' | 'sent' | 'passed' | 'too_late';
}

export interface ReminderSettings {
    assignmentId: string;
    title: string;
    category: AssignmentCategory;
    maxMarks: number;
    course: { _id: string; title?: string; code?: string } | string;
    dueDate: string;
    isCustom: boolean;
    muted: boolean;
    submitted: boolean;
    offsetsMinutes: number[];
    defaultOffsetsMinutes: number[];
    schedule: ReminderSlot[];
    nextReminderAt: string | null;
}

export const fetchMyReminders = (token: string): Promise<{ defaults: number[]; reminders: ReminderSettings[] }> =>
    api.get('/reminders/my', token);

export const fetchReminderSettings = (token: string, assignmentId: string): Promise<ReminderSettings> =>
    api.get(`/reminders/assignments/${assignmentId}`, token);

export const saveReminderSettings = (token: string, assignmentId: string, body: { offsetsMinutes?: number[]; muted?: boolean }): Promise<ReminderSettings> =>
    api.put(`/reminders/assignments/${assignmentId}`, body as Record<string, unknown>, token);

export const resetReminderSettings = (token: string, assignmentId: string): Promise<ReminderSettings> =>
    api.delete(`/reminders/assignments/${assignmentId}`, token);

/** "2 days", "1 day 3 hours", "45 minutes" */
export const humanizeMinutes = (mins: number) => {
    const m = Math.max(0, Math.round(mins));
    if (m < 60) return `${m} min`;
    const d = Math.floor(m / 1440);
    const h = Math.floor((m % 1440) / 60);
    const r = m % 60;
    if (d) return `${d} day${d === 1 ? '' : 's'}${h ? ` ${h} hr` : ''}`;
    return `${h} hr${h === 1 ? '' : 's'}${r ? ` ${r} min` : ''}`;
};

export const timeUntil = (iso: string) => humanizeMinutes((new Date(iso).getTime() - Date.now()) / 60000);
