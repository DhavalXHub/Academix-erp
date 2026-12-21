/**
 * ConfirmDialog — app-wide, accessible replacement for window.confirm().
 *
 * Visual design is taken from the existing in-app ConfirmModal (AdminCoursesPage).
 * Usage (anywhere):   if (!(await confirmDialog({ title, message, confirmLabel, tone: 'danger' }))) return;
 * Mount <ConfirmDialogHost /> once (App.tsx).
 */
import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';

export interface ConfirmOptions {
    title: string;
    message?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    tone?: 'danger' | 'success' | 'primary';
}

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };
let enqueue: ((p: Pending) => void) | null = null;

export const confirmDialog = (opts: ConfirmOptions | string): Promise<boolean> => {
    const o = typeof opts === 'string' ? { title: opts } : opts;
    if (!enqueue) return Promise.resolve(window.confirm([o.title, o.message].filter(Boolean).join('\n\n')));
    return new Promise((resolve) => enqueue!({ ...o, resolve }));
};

const TONE_BG: Record<string, string> = {
    danger: 'linear-gradient(135deg,#ef4444,#dc2626)',
    success: 'linear-gradient(135deg,#10b981,#059669)',
    primary: 'var(--primary)',
};
const TONE_ICON: Record<string, React.ReactNode> = {
    danger: <AlertTriangle size={32} color="#dc2626" />,
    success: <CheckCircle2 size={32} color="#059669" />,
    primary: <Info size={32} color="var(--primary)" />,
};

export const ConfirmDialogHost: React.FC = () => {
    const [current, setCurrent] = useState<Pending | null>(null);
    const activeRef = useRef<Pending | null>(null);
    const queue = useRef<Pending[]>([]);
    const dialogRef = useRef<HTMLDivElement>(null);
    const returnFocus = useRef<HTMLElement | null>(null);

    const close = useRef<(ok: boolean) => void>(() => {});
    close.current = (ok: boolean) => {
        const prev = activeRef.current;
        if (!prev) return;
        const next = queue.current.shift() || null;
        activeRef.current = next;
        setCurrent(next);
        if (!next) window.setTimeout(() => returnFocus.current?.focus?.(), 0);
        // Resolve after activeRef/queue advance so sequential `await confirmDialog(...)` calls never deadlock.
        prev.resolve(ok);
    };

    // Mount once so `enqueue` never captures a stale `current` closure or unregisters between dialogs.
    useEffect(() => {
        enqueue = (p) => {
            if (activeRef.current || queue.current.length) {
                queue.current.push(p);
                return;
            }
            returnFocus.current = document.activeElement as HTMLElement | null;
            activeRef.current = p;
            setCurrent(p);
        };
        return () => { enqueue = null; };
    }, []);

    useEffect(() => {
        if (!current) return;
        // Destructive actions focus Cancel by default; others focus the confirm button.
        const sel = current.tone === 'danger' || !current.tone ? '[data-cancel]' : '[data-confirm]';
        dialogRef.current?.querySelector<HTMLButtonElement>(sel)?.focus();
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.preventDefault(); close.current(false); }
            if (e.key === 'Tab' && dialogRef.current) {
                const items = Array.from(dialogRef.current.querySelectorAll<HTMLButtonElement>('button'));
                const i = items.indexOf(document.activeElement as HTMLButtonElement);
                e.preventDefault();
                items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [current]);

    if (!current) return null;
    const tone = current.tone || 'danger';
    return (
        <div style={s.overlay} onClick={() => close.current(false)}>
            <div
                ref={dialogRef} role="alertdialog" aria-modal="true"
                aria-labelledby="confirm-title" aria-describedby={current.message ? 'confirm-msg' : undefined}
                style={s.modal} onClick={(e) => e.stopPropagation()}
            >
                <div style={s.icon} aria-hidden>{TONE_ICON[tone]}</div>
                <h2 id="confirm-title" style={s.title}>{current.title}</h2>
                {current.message && <p id="confirm-msg" style={s.msg}>{current.message}</p>}
                <div style={s.actions}>
                    <button type="button" data-cancel style={s.cancel} onClick={() => close.current(false)}>
                        {current.cancelLabel || 'Cancel'}
                    </button>
                    <button type="button" data-confirm style={{ ...s.confirm, background: TONE_BG[tone] }} onClick={() => close.current(true)}>
                        {current.confirmLabel || 'Confirm'}
                    </button>
                </div>
            </div>
        </div>
    );
};

const s: Record<string, React.CSSProperties> = {
    overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000, padding: 20 },
    modal: { background: 'var(--card-bg)', borderRadius: 20, padding: '32px 28px', maxWidth: 420, width: '100%', textAlign: 'center', boxShadow: '0 32px 80px rgba(0,0,0,0.25)', border: '1px solid var(--border-color)' },
    icon: { fontSize: 36, marginBottom: 12, lineHeight: 1 },
    title: { fontSize: 19, fontWeight: 800, color: 'var(--text-main)', margin: '0 0 10px', lineHeight: 1.35 },
    msg: { fontSize: 14, color: 'var(--text-muted)', lineHeight: 1.6, margin: '0 0 24px', whiteSpace: 'pre-line' },
    actions: { display: 'flex', gap: 12, marginTop: 8 },
    cancel: { flex: 1, padding: '12px 0', borderRadius: 10, border: '1px solid var(--border-color)', background: 'var(--page-bg)', color: 'var(--text-main)', fontSize: 14, fontWeight: 600, cursor: 'pointer' },
    confirm: { flex: 1, padding: '12px 0', borderRadius: 10, border: 'none', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer' },
};

export default ConfirmDialogHost;
