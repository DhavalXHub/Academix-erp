import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import ThemeToggle from '../ThemeToggle';
import { Menu, X } from 'lucide-react';

const NAV_LINKS = [
    { label: 'Features', href: '#features' },
    { label: 'AI quizzes', href: '#process' },
    { label: 'Portals', href: '#roles' },
    { label: 'Admissions', to: '/admissions/apply' },
];

const Navbar: React.FC = () => {
    const [mobileOpen, setMobileOpen] = useState(false);
    const [scrolled, setScrolled] = useState(false);
    const mobileMenuRef = useRef<HTMLDivElement>(null);

    /* Shadow on scroll */
    useEffect(() => {
        const handler = () => setScrolled(window.scrollY > 12);
        window.addEventListener('scroll', handler, { passive: true });
        return () => window.removeEventListener('scroll', handler);
    }, []);

    /* Close mobile menu on outside click */
    useEffect(() => {
        if (!mobileOpen) return;
        const handler = (e: MouseEvent) => {
            if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
                setMobileOpen(false);
            }
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [mobileOpen]);

    /* Lock scroll when mobile menu is open */
    useEffect(() => {
        document.body.style.overflow = mobileOpen ? 'hidden' : '';
        return () => { document.body.style.overflow = ''; };
    }, [mobileOpen]);

    const closeMobile = () => setMobileOpen(false);

    return (
        <nav className={`lp-nav${scrolled ? ' lp-nav-scrolled' : ''}`}>
            <div className="lp-nav-inner">
                {/* ── Logo ── */}
                <Link to="/" className="lp-logo" style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                    <img src="/favicon.png?v=2" alt="" style={{ width: 32, height: 32, objectFit: 'contain' }} />
                    <span>Academix</span>
                </Link>

                {/* ── Desktop nav links ── */}
                <ul className="lp-nav-links">
                    <li><a href="#features">Features</a></li>
                    <li><a href="#process">AI quizzes</a></li>
                    <li><a href="#roles">Portals</a></li>
                    <li><Link to="/admissions/apply" style={{ color: 'inherit', textDecoration: 'none', fontSize: 'inherit', fontWeight: 'inherit' }}>Admissions</Link></li>
                </ul>

                {/* ── Desktop right actions ── */}
                <div className="lp-nav-right">
                    <ThemeToggle />
                    <Link to="/admissions/apply" className="lp-btn-secondary lp-nav-login">Apply</Link>
                    <Link to="/login" className="lp-btn-primary lp-nav-cta-btn">Sign in</Link>
                </div>

                {/* ── Mobile: Theme + Hamburger ── */}
                <div className="lp-nav-mobile-actions">
                    <ThemeToggle />
                    <button
                        className="lp-hamburger"
                        onClick={() => setMobileOpen(v => !v)}
                        aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
                        aria-expanded={mobileOpen}
                    >
                        {mobileOpen ? <X size={22} /> : <Menu size={22} />}
                    </button>
                </div>
            </div>

            {/* ── Mobile drawer ── */}
            {mobileOpen && (
                <>
                    {/* Backdrop */}
                    <div className="lp-mobile-backdrop" onClick={closeMobile} aria-hidden="true" />

                    {/* Menu panel */}
                    <div className="lp-mobile-menu" ref={mobileMenuRef}>
                        <ul className="lp-mobile-links">
                            {NAV_LINKS.map(link => (
                                <li key={link.label}>
                                    {link.to ? (
                                        <Link to={link.to} className="lp-mobile-link" onClick={closeMobile}>{link.label}</Link>
                                    ) : (
                                        <a href={link.href} className="lp-mobile-link" onClick={closeMobile}>{link.label}</a>
                                    )}
                                </li>
                            ))}
                        </ul>
                        <div className="lp-mobile-cta">
                            <Link to="/admissions/apply" className="lp-btn-secondary" onClick={closeMobile} style={{ textAlign: 'center' }}>
                                Apply
                            </Link>
                            <Link to="/login" className="lp-btn-primary" onClick={closeMobile} style={{ textAlign: 'center' }}>
                                Sign in
                            </Link>
                        </div>
                    </div>
                </>
            )}
        </nav>
    );
};

export default Navbar;
