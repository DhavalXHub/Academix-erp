import React, { useEffect, useMemo, useState } from 'react';
import { BellRing, BellOff, Plus, X } from 'lucide-react';
import {
    fetchReminderSettings, saveReminderSettings, resetReminderSettings, humanizeMinutes,
    type ReminderSettings as Settings,
} from '@/services/reminderService';

const PRESETS = [3 * 1440, 2 * 1440, 1440, 12 * 60, 6 * 60, 3 * 60, 2 * 60, 60, 30];
const UNIT_MIN = { minutes: 1, hours: 60, days: 1440 } as const;
type Unit = keyof typeof UNIT_MIN;

const STATUS_TEXT: Record<string, string> = { scheduled: 'Scheduled', sent: 'Sent', passed: 'Passed', too_late: 'Too late to schedule' };

interface Props {
    token: string;
    assignmentId: string;
    dueDate: string;
    onChanged?: (s: Settings) => void;
    /** Changes when a new notification arrives, so sent reminders show as sent. */
    refreshKey?: string;
}

/**
 * Lets a student choose when to be reminded before a deadline ("2 days, 24 hours, 2 hours before").
 * Without a choice the default schedule applies; reminders stop once the work is submitted.
 */
const ReminderSettings: React.FC<Props> = ({ token, assignmentId, dueDate, onChanged, refreshKey }) => {
    const [settings, setSettings] = useState<Settings | null>(null);
    const [selected, setSelected] = useState<number[]>([]);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);
    const [customValue, setCustomValue] = useState(4);
    const [customUnit, setCustomUnit] = useState<Unit>('hours');
    const [permission, setPermission] = useState<string>(typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'unsupported');

    const apply = (s: Settings) => {
        setSettings(s);
        setSelected(s.muted ? [] : s.offsetsMinutes);
        onChanged?.(s);
    };

    useEffect(() => {
        let alive = true;
        setSettings(null); setError(''); setNotice('');
        fetchReminderSettings(token, assignmentId)
            .then((s) => { if (alive) apply(s); })
            .catch((e) => { if (alive) setError(e.message || 'Could not load reminders.'); });
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [token, assignmentId]);

    // Quiet refresh (keeps unsaved chip changes) when a notification arrives.
    useEffect(() => {
        if (!refreshKey) return;
        fetchReminderSettings(token, assignmentId).then((s) => setSettings(s)).catch(() => {});
    }, [refreshKey, token, assignmentId]);

    const minutesLeft = (new Date(dueDate).getTime() - Date.now()) / 60000;
    const options = useMemo(() => [...new Set([...PRESETS, ...selected])].sort((a, b) => b - a), [selected]);
    const dirty = settings ? JSON.stringify([...selected].sort((a, b) => b - a)) !== JSON.stringify(settings.muted ? [] : settings.offsetsMinutes) : false;

    const toggle = (m: number) => setSelected((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));

    const addCustom = () => {
        const mins = Math.round(customValue * UNIT_MIN[customUnit]);
        if (!Number.isFinite(mins) || mins < 5 || mins > 14 * 1440) return setError('A reminder must be between 5 minutes and 14 days before the deadline.');
        if (mins >= minutesLeft) return setError('That moment has already passed for this deadline.');
        setError('');
        setSelected((prev) => (prev.includes(mins) ? prev : [...prev, mins]));
    };

    const run = async (fn: () => Promise<Settings>, ok: string) => {
        setBusy(true); setError(''); setNotice('');
        try { apply(await fn()); setNotice(ok); } catch (e: any) { setError(e.message || 'Could not save reminders.'); } finally { setBusy(false); }
    };

    const save = () => {
        if (!selected.length) return setError('Pick at least one reminder, or use "Turn off reminders".');
        run(() => saveReminderSettings(token, assignmentId, { offsetsMinutes: selected }), 'Your reminders are saved.');
    };

    const enableDesktop = async () => {
        if (!('Notification' in window)) return;
        const p = await window.Notification.requestPermission();
        setPermission(p);
    };

    if (error && !settings) return <div style={s.box}><p role="alert" style={s.err}>{error}</p></div>;
    if (!settings) return <div style={s.box}><p style={s.muted}>Loading reminders…</p></div>;
    if (settings.submitted) return null; // nothing to remind about

    const fmt = (iso: string) => new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

    return (
        <section style={s.box} aria-labelledby={`rem-${assignmentId}`}>
            <h4 id={`rem-${assignmentId}`} style={s.title}>
                {settings.muted ? <BellOff size={16} aria-hidden /> : <BellRing size={16} aria-hidden />} Deadline reminders
            </h4>
            <p style={s.muted}>
                {settings.muted
                    ? 'Reminders are off for this task.'
                    : settings.isCustom
                        ? 'Using your own reminders.'
                        : `Using the default reminders (${settings.defaultOffsetsMinutes.map(humanizeMinutes).join(', ')} before). Choose your own below.`}
                {settings.nextReminderAt && <> Next reminder: <strong>{fmt(settings.nextReminderAt)}</strong>.</>}
            </p>

            <div role="group" aria-label="Remind me before the deadline" style={s.chips}>
                {options.map((m) => {
                    const on = selected.includes(m);
                    const past = m >= minutesLeft;
                    return (
                        <button
                            key={m} type="button" aria-pressed={on} disabled={past && !on}
                            title={past ? 'This moment has already passed' : undefined}
                            aria-label={`${humanizeMinutes(m)} before${past ? ' (already passed)' : ''}`}
                            onClick={() => toggle(m)}
                            style={{ ...s.chip, ...(on ? s.chipOn : {}), ...(past && !on ? s.chipOff : {}) }}
                        >
                            {humanizeMinutes(m)}{on && <X size={12} aria-hidden style={{ marginLeft: 4 }} />}
                        </button>
                    );
                })}
            </div>

            <div style={s.customRow}>
                <label htmlFor={`rem-val-${assignmentId}`} style={s.small}>Custom:</label>
                <input id={`rem-val-${assignmentId}`} type="number" min={1} value={customValue} style={s.num}
                    onChange={(e) => setCustomValue(Number(e.target.value))} />
                <select aria-label="Unit" value={customUnit} style={s.unit} onChange={(e) => setCustomUnit(e.target.value as Unit)}>
                    <option value="minutes">minutes</option><option value="hours">hours</option><option value="days">days</option>
                </select>
                <span style={s.small}>before</span>
                <button type="button" style={s.addBtn} onClick={addCustom}><Plus size={14} aria-hidden /> Add</button>
            </div>

            <div aria-live="polite">
                {error && <p role="alert" style={s.err}>{error}</p>}
                {notice && <p style={s.ok}>{notice}</p>}
            </div>

            <div style={s.actions}>
                <button type="button" style={s.primary} disabled={busy || !dirty} onClick={save}>{busy ? 'Saving…' : 'Save my reminders'}</button>
                {(settings.isCustom || settings.muted) && (
                    <button type="button" style={s.secondary} disabled={busy} onClick={() => run(() => resetReminderSettings(token, assignmentId), 'Default reminders restored.')}>Use defaults</button>
                )}
                {!settings.muted && (
                    <button type="button" style={s.ghost} disabled={busy} onClick={() => run(() => saveReminderSettings(token, assignmentId, { muted: true }), 'Reminders turned off for this task.')}>Turn off reminders</button>
                )}
            </div>

            {settings.schedule.length > 0 && (
                <ul style={s.schedule}>
                    {settings.schedule.map((slot) => (
                        <li key={slot.offsetMinutes} style={s.slot}>
                            <span>{slot.label} before · {fmt(slot.at)}</span>
                            <span style={{ ...s.status, ...(slot.status === 'scheduled' ? s.stScheduled : slot.status === 'sent' ? s.stSent : {}) }}>{STATUS_TEXT[slot.status]}</span>
                        </li>
                    ))}
                </ul>
            )}

            {permission === 'default' && (
                <p style={s.small}>
                    Want reminders even when this tab is in the background?{' '}
                    <button type="button" style={s.link} onClick={enableDesktop}>Enable desktop alerts</button>
                </p>
            )}
            <p style={s.small}>Reminders appear in the bell menu and as pop-ups while Academix is open. They stop as soon as you submit.</p>
        </section>
    );
};

const s: Record<string, React.CSSProperties> = {
    box: { marginTop: 16, padding: 14, borderRadius: 12, border: '1px solid var(--border-color)', background: 'var(--page-bg)' },
    title: { display: 'flex', alignItems: 'center', gap: 6, margin: '0 0 4px', fontSize: 14, fontWeight: 700, color: 'var(--text-main)' },
    muted: { margin: '0 0 10px', fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5 },
    chips: { display: 'flex', flexWrap: 'wrap', gap: 6 },
    chip: { display: 'inline-flex', alignItems: 'center', padding: '6px 10px', borderRadius: 999, border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-main)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer' },
    chipOn: { background: 'var(--primary)', borderColor: 'var(--primary)', color: '#fff' },
    chipOff: { opacity: 0.45, cursor: 'not-allowed' },
    customRow: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 10 },
    num: { width: 64, padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-main)', fontSize: 13 },
    unit: { padding: '6px 8px', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-main)', fontSize: 13 },
    addBtn: { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--primary)', fontWeight: 600, fontSize: 13, cursor: 'pointer' },
    actions: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 },
    primary: { padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--primary)', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer' },
    secondary: { padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--text-main)', fontWeight: 600, fontSize: 13, cursor: 'pointer' },
    ghost: { padding: '8px 14px', borderRadius: 8, border: 'none', background: 'none', color: 'var(--text-muted)', fontWeight: 600, fontSize: 13, cursor: 'pointer' },
    schedule: { listStyle: 'none', padding: 0, margin: '12px 0 0', display: 'flex', flexDirection: 'column', gap: 4 },
    slot: { display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12.5, color: 'var(--text-main)', padding: '4px 0', borderTop: '1px dashed var(--border-color)' },
    status: { fontWeight: 600, color: 'var(--text-muted)', whiteSpace: 'nowrap' },
    stScheduled: { color: 'var(--primary)' },
    stSent: { color: '#059669' },
    small: { fontSize: 12, color: 'var(--text-muted)', margin: '8px 0 0' },
    link: { background: 'none', border: 'none', padding: 0, color: 'var(--primary)', fontWeight: 600, fontSize: 12, cursor: 'pointer', textDecoration: 'underline' },
    err: { margin: '8px 0 0', fontSize: 13, color: '#dc2626' },
    ok: { margin: '8px 0 0', fontSize: 13, color: '#059669' },
};

export default ReminderSettings;
