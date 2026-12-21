import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { QrCode, BookOpen, Timer, FileCheck2, MessagesSquare, Wallet, GraduationCap, Presentation, Settings2 } from 'lucide-react';
import Navbar from '../components/landing/Navbar';
import Hero from '../components/landing/Hero';
import FeatureCard from '../components/landing/FeatureCard';
import Footer from '../components/landing/Footer';
import './landing.css';

const FEATURES = [
    { icon: <QrCode size={24} />, title: 'Attendance', description: 'Mark a class by hand, or open a QR session that students scan from their phones. Late arrivals are recorded, and anyone below 75% is flagged.' },
    { icon: <BookOpen size={24} />, title: 'Courses and assignments', description: 'Each course has its syllabus, files, announcements and assignments. Students upload work, faculty grade it with feedback, and reminders go out before deadlines.' },
    { icon: <Timer size={24} />, title: 'Quizzes', description: 'Timed quizzes that mark themselves. Faculty see every attempt and the class average for each quiz.' },
    { icon: <FileCheck2 size={24} />, title: 'AI quiz drafts', description: 'Upload lecture notes as a PDF and get draft questions, each tied to the page it came from. Nothing reaches students until a faculty member approves it.' },
    { icon: <MessagesSquare size={24} />, title: 'AI tutor and messages', description: 'Students can ask the tutor about course material and see which pages the answer came from, or message their faculty directly.' },
    { icon: <Wallet size={24} />, title: 'Fees and reports', description: 'Invoices, online payment with a PDF receipt, and admin dashboards for enrollment and fee collection.' },
];

const STEPS = [
    { step: 1, title: 'Upload the notes', desc: 'Faculty upload a PDF, or pick a file already in the course.' },
    { step: 2, title: 'Get drafts', desc: 'The AI service writes multiple-choice questions and records the source page for each one.' },
    { step: 3, title: 'Review each question', desc: 'Every question is checked against its page. Faculty edit, approve or reject them one at a time.' },
    { step: 4, title: 'Publish', desc: 'Approved questions become an ordinary Academix quiz, with a time limit and a due date.' },
];

const LandingPage: React.FC = () => {
    useEffect(() => {
        document.documentElement.style.scrollBehavior = 'smooth';
        return () => { document.documentElement.style.scrollBehavior = ''; };
    }, []);

    return (
        <div className="lp-root">
            <Navbar />
            <main>
            <Hero />

            {/* ── FACTS BAR ── */}
            <section className="lp-stats">
                <div className="lp-stats-inner">
                    <div className="lp-stat-item">
                        <span className="lp-stat-number">3 portals</span>
                        <span className="lp-stat-label-text">Student, faculty and admin</span>
                    </div>
                    <div className="lp-stat-divider"></div>
                    <div className="lp-stat-item">
                        <span className="lp-stat-number">QR</span>
                        <span className="lp-stat-label-text">Attendance taken in class</span>
                    </div>
                    <div className="lp-stat-divider"></div>
                    <div className="lp-stat-item">
                        <span className="lp-stat-number">Page-cited</span>
                        <span className="lp-stat-label-text">AI questions and tutor answers</span>
                    </div>
                </div>
            </section>

            {/* ── FEATURES ── */}
            <section id="features" className="lp-features">
                <div className="lp-section-inner">
                    <div className="lp-section-head">
                        <span className="lp-section-label">What's included</span>
                        <h2 className="lp-section-title">The day-to-day work of a college</h2>
                        <p className="lp-section-sub">Attendance, coursework, quizzes, results and fees, kept in one system instead of spreadsheets and group chats.</p>
                    </div>
                    <div className="lp-features-grid">
                        {FEATURES.map(f => (
                            <FeatureCard key={f.title} icon={f.icon} title={f.title} description={f.description} />
                        ))}
                    </div>
                </div>
            </section>

            {/* ── HOW A QUIZ GETS MADE ── */}
            <section id="process" className="lp-process">
                <div className="lp-section-inner">
                    <div className="lp-section-head">
                        <span className="lp-section-label">AI Studio</span>
                        <h2 className="lp-section-title">How a quiz gets made</h2>
                        <p className="lp-section-sub">The AI writes drafts. Faculty decide what students see.</p>
                    </div>
                    <div className="lp-process-steps">
                        {STEPS.map(s => (
                            <div key={s.step} className="lp-step">
                                <div className="lp-step-num">{s.step}</div>
                                <h3 className="lp-step-title">{s.title}</h3>
                                <p className="lp-step-desc">{s.desc}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* ── ROLE-BASED PORTALS ── */}
            <section id="roles" className="lp-roles">
                <div className="lp-section-inner">
                    <div className="lp-section-head">
                        <span className="lp-section-label" style={{ color: 'var(--primary-light)' }}>Portals</span>
                        <h2 className="lp-section-title lp-roles-title">One sign-in, three portals</h2>
                        <p className="lp-section-sub lp-roles-sub">Each role sees the tools it needs and nothing else. Access is checked on the server, not just hidden in the interface.</p>
                    </div>
                    <div className="lp-roles-grid">
                        <div className="lp-role-card">
                            <div className="lp-role-icon"><GraduationCap size={28} /></div>
                            <h3 className="lp-role-title">Students</h3>
                            <p className="lp-role-desc">Courses, assignments, quizzes, attendance, results and fees in one place, plus the AI tutor for questions about course material.</p>
                            <Link to="/login" className="lp-role-link">Sign in →</Link>
                        </div>
                        <div className="lp-role-card">
                            <div className="lp-role-icon"><Presentation size={28} /></div>
                            <h3 className="lp-role-title">Faculty</h3>
                            <p className="lp-role-desc">Take attendance, post materials, grade work, build quizzes by hand or from AI drafts, and keep mentoring notes for your students.</p>
                            <Link to="/login" className="lp-role-link">Sign in →</Link>
                        </div>
                        <div className="lp-role-card">
                            <div className="lp-role-icon"><Settings2 size={28} /></div>
                            <h3 className="lp-role-title">Administrators</h3>
                            <p className="lp-role-desc">Manage users, departments, courses and timetables; handle admissions, invoices and campus-wide announcements.</p>
                            <Link to="/login" className="lp-role-link">Sign in →</Link>
                        </div>
                    </div>
                </div>
            </section>

            {/* ── CTA ── */}
            <section className="lp-cta">
                <div className="lp-cta-inner">
                    <h2>Applying to study here?</h2>
                    <p className="lp-cta-sub">Send your admission application online. If you already have an account, sign in.</p>
                    <div className="lp-cta-actions">
                        <Link to="/admissions/apply" className="lp-btn-light">Apply for admission</Link>
                        <Link to="/login" className="lp-btn-ghost">Sign in</Link>
                    </div>
                </div>
            </section>
            </main>

            <Footer />
        </div>
    );
};

export default LandingPage;
