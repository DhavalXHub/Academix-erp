import React from 'react';
import { Link } from 'react-router-dom';

const Hero: React.FC = () => {
    return (
        <section className="lp-hero">
            <div className="lp-hero-inner">
                {/* Left: Copy */}
                <div>
                    <div className="lp-hero-badge">
                        <span className="lp-hero-badge-dot"></span>
                        Now with AI quiz drafts, reviewed by faculty
                    </div>
                    <h1>
                        Run your college<br />
                        <span>from one place</span>
                    </h1>
                    <p className="lp-hero-sub">
                        Courses, attendance, assignments, quizzes, results and fees for students, faculty and administrators. Faculty can turn their own lecture notes into quiz drafts and publish only the questions they approve.
                    </p>
                    <div className="lp-hero-btns">
                        <Link to="/login" className="lp-btn-primary">Sign in</Link>
                        <a href="#features" className="lp-btn-secondary">See what's included</a>
                    </div>
                </div>

                {/* Right: a real screenshot of the faculty dashboard (demo data) */}
                <div className="lp-mockup">
                    <div className="lp-mockup-wrapper">
                        <div className="lp-mockup-chrome">
                            <div className="lp-dot lp-dot-r"></div>
                            <div className="lp-dot lp-dot-y"></div>
                            <div className="lp-dot lp-dot-g"></div>
                            <div className="lp-chrome-url">/faculty/dashboard</div>
                        </div>
                        <div className="lp-mockup-body lp-mockup-shot">
                            <img
                                src="/screenshots/faculty-dashboard.webp"
                                alt="Academix faculty dashboard showing course stats, an attendance chart and the timetable"
                                width={1440}
                                height={900}
                                loading="eager"
                                decoding="async"
                            />
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
};

export default Hero;
