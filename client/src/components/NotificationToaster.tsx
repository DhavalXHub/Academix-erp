import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, X } from 'lucide-react';
import { useSocket } from '@/contexts/SocketContext';

interface Toast { id: string; message: string; link: string; type: string }

const URGENT = new Set(['assignment_reminder', 'assignment_deadline_1day', 'assignment_deadline_1hour']);

/**
 * Shows every live notification as a dismissible toast with an "Open" link, so students notice
 * new quizzes, assignments and deadline reminders without opening the bell menu. When the tab is
 * in the background and the user has allowed it, the browser's own notification is shown too.
 */
const NotificationToaster: React.FC = () => {
    const { socket } = useSocket();
    const navigate = useNavigate();
    const [toasts, setToasts] = useState<Toast[]>([]);
    const timers = useRef<Record<string, number>>({});

    const dismiss = (id: string) => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
        window.clearTimeout(timers.current[id]);
        delete timers.current[id];
    };

    useEffect(() => {
        if (!socket) return;
        const onNotif = (n: { _id?: string; message?: string; linkAction?: string; type?: string }) => {
            if (!n?.message || n.type === 'message') return; // chat has its own toasts
            const toast: Toast = { id: n._id || `${Date.now()}`, message: n.message, link: n.linkAction || '', type: n.type || 'general' };
            setToasts((prev) => [toast, ...prev.filter((t) => t.id !== toast.id)].slice(0, 3));
            timers.current[toast.id] = window.setTimeout(() => dismiss(toast.id), URGENT.has(toast.type) ? 15000 : 7000);

            if (document.hidden && 'Notification' in window && window.Notification.permission === 'granted') {
                try {
                    const sys = new window.Notification('Academix', { body: n.message, tag: toast.id });
                    sys.onclick = () => { window.focus(); if (toast.link) navigate(toast.link); sys.close(); };
                } catch { /* some browsers only allow notifications from a service worker */ }
            }
        };
        socket.on('newNotification', onNotif);
        return () => { socket.off('newNotification', onNotif); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [socket, navigate]);

    useEffect(() => () => Object.values(timers.current).forEach((t) => window.clearTimeout(t)), []);

    if (!toasts.length) return null;
    return (
        <div style={s.region} role="region" aria-label="Notifications">
            {toasts.map((t) => (
                <div key={t.id} role={URGENT.has(t.type) ? 'alert' : 'status'} style={{ ...s.toast, ...(URGENT.has(t.type) ? s.urgent : {}) }}>
                    <Bell size={18} aria-hidden style={{ flexShrink: 0, marginTop: 2, color: URGENT.has(t.type) ? '#b45309' : 'var(--primary)' }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <p style={s.msg}>{t.message}</p>
                        {t.link && (
                            <button type="button" style={s.open} onClick={() => { dismiss(t.id); navigate(t.link); }}>Open</button>
                        )}
                    </div>
                    <button type="button" style={s.close} aria-label="Dismiss notification" onClick={() => dismiss(t.id)}><X size={16} /></button>
                </div>
            ))}
        </div>
    );
};

const s: Record<string, React.CSSProperties> = {
    region: { position: 'fixed', right: 16, bottom: 16, zIndex: 10002, display: 'flex', flexDirection: 'column', gap: 10, width: 'min(380px, calc(100vw - 32px))' },
    toast: { display: 'flex', gap: 10, alignItems: 'flex-start', padding: '12px 12px 12px 14px', borderRadius: 12, background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderLeft: '4px solid var(--primary)', boxShadow: '0 10px 25px rgba(0,0,0,0.15)' },
    urgent: { borderLeftColor: '#f59e0b' },
    msg: { margin: 0, fontSize: 13.5, lineHeight: 1.45, color: 'var(--text-main)', wordBreak: 'break-word' },
    open: { marginTop: 6, padding: 0, background: 'none', border: 'none', color: 'var(--primary)', fontWeight: 600, fontSize: 13, cursor: 'pointer' },
    close: { background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 2, display: 'flex' },
};

export default NotificationToaster;
