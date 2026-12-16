import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { ThemeProvider } from './contexts/ThemeContext';


// App-wide non-blocking notifications: window.alert() renders an accessible toast.
const toastRegion = (() => {
    const el = document.createElement('div');
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    Object.assign(el.style, {
        position: 'fixed', top: '16px', right: '16px', left: 'auto', zIndex: '10001',
        display: 'flex', flexDirection: 'column', gap: '8px', maxWidth: 'min(420px, calc(100vw - 32px))', pointerEvents: 'none',
    });
    document.body.appendChild(el);
    return el;
})();

const ERROR_HINT = /error|fail|invalid|could not|cannot|can't|unable|denied|not allowed|required|expired|exceed/i;

window.alert = (message?: unknown) => {
    const text = String(message ?? '');
    const isError = ERROR_HINT.test(text);
    const toast = document.createElement('div');
    toast.textContent = (isError ? '⚠️ ' : '✅ ') + text;
    if (isError) toast.setAttribute('role', 'alert');
    Object.assign(toast.style, {
        padding: '12px 16px', borderRadius: '10px', pointerEvents: 'auto', cursor: 'pointer',
        backgroundColor: isError ? '#fee2e2' : '#d1fae5',
        color: isError ? '#991b1b' : '#065f46',
        border: `1px solid ${isError ? '#fca5a5' : '#6ee7b7'}`,
        boxShadow: '0 4px 12px rgba(0,0,0,0.12)', fontSize: '14px', fontFamily: '"Inter", sans-serif', fontWeight: '500',
        lineHeight: '1.45', whiteSpace: 'pre-line', wordBreak: 'break-word',
    });
    toast.title = 'Dismiss';
    toast.onclick = () => toast.remove();
    toastRegion.appendChild(toast);
    setTimeout(() => toast.remove(), isError ? 6000 : 3500);
};


ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </React.StrictMode>,
);
