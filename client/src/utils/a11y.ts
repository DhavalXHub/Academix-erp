import type { KeyboardEvent } from 'react';

/**
 * Props that make a clickable card or row usable from the keyboard: focusable with Tab, announced as a button,
 * and activated with Enter or Space, like a native <button>. Spread it on the element and keep its onClick:
 * <div onClick={open} {...pressable(open)}>
 */
export function pressable(onActivate: () => void) {
    return {
        role: 'button' as const,
        tabIndex: 0,
        onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
            if (e.target !== e.currentTarget) return; // let inner buttons and inputs handle their own keys
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onActivate();
            }
        },
    };
}
