import React, { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchAdminAnalytics, AdminAnalytics } from '@/services/analyticsService';
import { showErrorToast } from '@/utils/errorHandler';
import FinanceStatsCards from '@/components/FinanceStatsCards';
import RevenueChart from '@/components/analytics/RevenueChart';
import DepartmentComparisonChart from '@/components/analytics/DepartmentComparisonChart';
import { formatMoney } from '@/utils/money';
import { GraduationCap, Users, BookOpen, Wallet, AlertTriangle } from 'lucide-react';

const AdminDashboard: React.FC = () => {
    const { accessToken } = useAuth();
    const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [errorMsg, setErrorMsg] = useState('');

    useEffect(() => {
        if (!accessToken) return;
        setIsLoading(true);
        setErrorMsg('');
        fetchAdminAnalytics(accessToken)
            .then(setAnalytics)
            .catch(err => {
                const message = showErrorToast(err, 'Failed to load administrative telemetry');
                setErrorMsg(message);
                console.error('[AdminDashboard] Analytics fetch error:', err);
            })
            .finally(() => setIsLoading(false));
    }, [accessToken]);

    if (isLoading) return <div style={styles.loader}>Compiling Organization Telemetry...</div>;

    if (errorMsg) return (
        <div style={styles.errorContainer}>
            <div style={styles.errorIcon}><AlertTriangle size={40} strokeWidth={1.5} /></div>
            <h3 style={styles.errorTitle}>Something went wrong</h3>
            <p style={styles.errorText}>Unable to load dashboard data. Please try again later.</p>
            <button style={styles.retryBtn} onClick={() => window.location.reload()}>Retry</button>
        </div>
    );

    if (!analytics) return null;

    const topLevelStats = [
        { label: 'Active students', value: analytics.totalStudents, color: 'var(--primary)', icon: <GraduationCap size={22} /> },
        { label: 'Faculty', value: analytics.totalFaculty, color: '#10b981', icon: <Users size={22} /> },
        { label: 'Active courses', value: analytics.totalCourses, color: '#f59e0b', icon: <BookOpen size={22} /> },
        { label: 'Pending dues', value: formatMoney(analytics.pendingDues), color: '#ef4444', icon: <Wallet size={22} /> },
    ];

    const revenueData = analytics.revenueTrend || [];
    const deptData = analytics.deptPerformance || [];

    return (
        <div style={styles.page}>
            <div style={styles.header}>
                <h1 style={styles.title}>Dashboard</h1>
                <p style={styles.subtitle}>Students, faculty, courses and fee collection across the institution.</p>
            </div>

            <FinanceStatsCards stats={topLevelStats} />

            <div className="chart-grid">
                <div className="erp-card" style={{ padding: 24 }}>
                    <div style={styles.cardHeader}>
                        <h3 style={styles.cardTitle}>Fees collected by month</h3>
                        <span style={styles.badgeSuccess}>Total: {formatMoney(analytics.totalRevenue)}</span>
                    </div>
                    {revenueData.length
                        ? <div className="chart-container"><RevenueChart data={revenueData} /></div>
                        : <p style={styles.emptyChart}>No payments recorded yet. Collected fees will be charted here by month.</p>}
                </div>

                <div className="erp-card" style={{ padding: 24 }}>
                    <div style={styles.cardHeader}>
                        <h3 style={styles.cardTitle}>Enrollments by department</h3>
                    </div>
                    {deptData.length
                        ? <div className="chart-container"><DepartmentComparisonChart data={deptData} /></div>
                        : <p style={styles.emptyChart}>No enrollments yet.</p>}
                </div>
            </div>
        </div>
    );
};

const styles: Record<string, React.CSSProperties> = {
    page: { maxWidth: 1400, margin: '0 auto', fontFamily: "'Inter', sans-serif" },
    header: { marginBottom: 32 },
    emptyChart: { margin: '2rem 0', fontSize: 14, color: 'var(--text-muted)', textAlign: 'center' },
    title: { fontSize: 26, fontWeight: 700, color: 'var(--text-main)', margin: 0 },
    subtitle: { fontSize: 14, color: 'var(--text-muted)', margin: '4px 0 0' },
    loader: { padding: '4rem', textAlign: 'center', fontSize: 15, color: 'var(--text-muted)' },
    errorContainer: { padding: '5rem 2rem', textAlign: 'center', maxWidth: 400, margin: '0 auto' },
    errorIcon: { fontSize: 48, marginBottom: 16 },
    errorTitle: { fontSize: 20, fontWeight: 700, color: 'var(--text-main)', margin: '0 0 8px' },
    errorText: { fontSize: 14, color: 'var(--text-muted)', margin: '0 0 24px', lineHeight: 1.6 },
    retryBtn: { padding: '10px 24px', background: '#2563eb', color:'var(--card-bg)', border: 'none', borderRadius: 10, fontWeight: 600, fontSize: 14, cursor: 'pointer' },
    cardHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24, flexWrap: 'wrap', gap: 8 },
    cardTitle: { margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-main)' },
    badgeSuccess: { background: '#dcfce7', color: '#166534', padding: '4px 12px', borderRadius: 99, fontSize: 13, fontWeight: 700 },
};

export default AdminDashboard;
