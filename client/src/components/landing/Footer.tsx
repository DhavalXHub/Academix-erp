import React from 'react';
import { Link } from 'react-router-dom';

const Footer: React.FC = () => {
    return (
        <footer id="contact" className="lp-footer">
            <div className="lp-footer-inner">
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                        <img src="/favicon.png?v=2" alt="" style={{ width: 28, height: 28, objectFit: 'contain' }} />
                        <span className="lp-footer-brand" style={{ margin: 0 }}>Academix</span>
                    </div>
                    <p className="lp-footer-tagline">
                        Academic management for colleges: courses, attendance, coursework, quizzes, results and fees, with AI quiz drafts that faculty review before students see them.
                    </p>
                </div>
                <div className="lp-footer-col">
                    <h3>Platform</h3>
                    <ul>
                        <li><a href="#features">Features</a></li>
                        <li><a href="#roles">Portals</a></li>
                        <li><a href="#process">AI quizzes</a></li>
                        <li><Link to="/login">Sign in</Link></li>
                    </ul>
                </div>
                <div className="lp-footer-col">
                    <h3>Students</h3>
                    <ul>
                        <li><Link to="/admissions/apply">Apply for admission</Link></li>
                        <li><Link to="/login">Student sign-in</Link></li>
                    </ul>
                </div>
            </div>
            <div className="lp-footer-bottom">
                <span>&copy; {new Date().getFullYear()} Academix</span>
            </div>
        </footer>
    );
};

export default Footer;
