import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { fetchAdminAnalytics } from '@/services/analyticsService';
import type { AdminAnalytics } from '@/services/analyticsService';
import { formatMoney, formatMoneyShort } from '@/utils/money';
import {
    ResponsiveContainer,
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    LineChart,
    Line,
    Legend,
} from 'recharts';
import { BarChart3 } from 'lucide-react';

const AdminAnalyticsPage: React.FC = () => {
    const { accessToken } = useAuth();
    const [data, setData] = useState<AdminAnalytics | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!accessToken) return;
        const load = async () => {
            setIsLoading(true);
            setError('');
            try {
                const res = await fetchAdminAnalytics(accessToken);
                setData(res);
            } catch (e: any) {
                setError(e?.message || 'Failed to load analytics.');
            } finally {
                setIsLoading(false);
            }
        };
        load();
    }, [accessToken]);

    const kpis = useMemo(() => {
        if (!data) return [];
        return [
            { label: 'Students', value: data.totalStudents, color: '#3b82f6' },
            { label: 'Faculty', value: data.totalFaculty, color: '#8b5cf6' },
            { label: 'Courses', value: data.totalCourses, color: '#10b981' },
            { label: 'Revenue', value: formatMoney(data.totalRevenue), color: '#059669' },
            { label: 'Pending Dues', value: formatMoney(data.pendingDues), color: '#ef4444' },
        ];
    }, [data]);

    if (isLoading) return <div style={styles.state}>Loading analytics…</div>;

    if (error) return (
        <div style={styles.errorContainer}>
            <div style={{ color: 'var(--text-muted)', marginBottom: 16 }}><BarChart3 size={36} strokeWidth={1.5} /></div>
            <h3 style={{ fontSize: 20, fontWeight: 700, color: 'var(--text-main)', margin: '0 0 8px' }}>Something went wrong</h3>
            <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: '0 0 24px', lineHeight: 1.6 }}>
                Unable to load analytics data. Please try again.
            </p>
            <button
                style={{ padding: '10px 24px', background: '#2563eb', color:'var(--card-bg)', border: 'none', borderRadius: 10, fontWeight: 600, fontSize: 14, cursor: 'pointer' }}
                onClick={() => window.location.reload()}
            >
                Retry
            </button>
        </div>
    );

    if (!data) return null;

    const revenueData = data.revenueTrend || [];
    const deptData = data.deptPerformance || [];

    return (
        <div style={styles.page}>
            <div style={styles.header}>
                <h1 style={styles.title}>Analytics</h1>
                <p style={styles.subtitle}>Enrollment and fee collection across departments.</p>
            </div>

            <div style={styles.kpiGrid}>
                {kpis.map(k => (
                    <div key={k.label} style={styles.kpiCard}>
                        <div style={styles.kpiLabel}>{k.label}</div>
                        <div style={{ ...styles.kpiValue, color: k.color }}>{k.value}</div>
                    </div>
                ))}
            </div>

            <div style={styles.chartsGrid}>
                <div style={styles.chartCard}>
                    <div style={styles.chartHeader}>
                        <h3 style={styles.chartTitle}>Enrollment by department</h3>
                        <span style={styles.chartHint}>Students per department</span>
                    </div>
                    <div style={styles.chartBody}>
                        {deptData.length === 0 ? <p style={styles.emptyChart}>No enrollments yet.</p> : (
                        <ResponsiveContainer width="100%" height={320}>
                            <BarChart data={deptData}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                                <XAxis dataKey="department" tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                                <YAxis tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                                <Tooltip
                                    contentStyle={{ borderRadius: 10, border: 'none', boxShadow: '0 4px 20px rgba(0,0,0,0.1)' }}
                                    cursor={{ fill: 'rgba(var(--primary-rgb),0.05)' }}
                                />
                                <Legend />
                                <Bar dataKey="enrollments" fill="var(--primary)" radius={[6, 6, 0, 0]} />
                            </BarChart>
                        </ResponsiveContainer>)}
                    </div>
                </div>

                <div style={styles.chartCard}>
                    <div style={styles.chartHeader}>
                        <h3 style={styles.chartTitle}>Fees collected</h3>
                        <span style={styles.chartHint}>By month</span>
                    </div>
                    <div style={styles.chartBody}>
                        {revenueData.length === 0 ? <p style={styles.emptyChart}>No payments recorded yet.</p> : (
                        <ResponsiveContainer width="100%" height={320}>
                            <LineChart data={revenueData}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                                <XAxis dataKey="label" tick={{ fontSize: 12, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                                <YAxis
                                    tick={{ fontSize: 12, fill: 'var(--text-muted)' }}
                                    axisLine={false} tickLine={false}
                                    tickFormatter={(v) => formatMoneyShort(v)}
                                />
                                <Tooltip
                                    contentStyle={{ borderRadius: 10, border: 'none', boxShadow: '0 4px 20px rgba(0,0,0,0.1)' }}
                                    formatter={(v: number) => [formatMoney(v), 'Revenue']}
                                />
                                <Legend />
                                <Line type="monotone" dataKey="revenue" stroke="#10b981" strokeWidth={3} dot={{ r: 4, fill: '#10b981', stroke:'var(--card-bg)', strokeWidth: 2 }} activeDot={{ r: 6 }} />
                            </LineChart>
                        </ResponsiveContainer>)}
                    </div>
                </div>
            </div>
        </div>
    );
};

const styles: Record<string, React.CSSProperties> = {
    page: { padding: '2rem', maxWidth: 1200, margin: '0 auto', fontFamily: "'Inter', sans-serif" },
    header: { marginBottom: '1.5rem' },
    title: { fontSize: 26, fontWeight: 800, color: 'var(--text-main)', margin: 0 },
    subtitle: { fontSize: 14, color: 'var(--text-muted)', margin: '6px 0 0' },
    state: { padding: '4rem', textAlign: 'center', color: 'var(--text-muted)' },
    emptyChart: { margin: '4rem 0', fontSize: 14, color: 'var(--text-muted)', textAlign: 'center' },
    errorContainer: { padding: '5rem 2rem', textAlign: 'center', maxWidth: 400, margin: '0 auto' },

    kpiGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 20 },
    kpiCard: { background:'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 16, padding: 20, boxShadow: '0 1px 3px rgba(0,0,0,0.05)' },
    kpiLabel: { fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' },
    kpiValue: { fontSize: 24, fontWeight: 800, marginTop: 10 },

    chartsGrid: { display: 'grid', gridTemplateColumns: '1fr', gap: 16 },
    chartCard: { background:'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: 16, overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' },
    chartHeader: { padding: '20px 20px 0' },
    chartTitle: { margin: 0, fontSize: 16, fontWeight: 800, color: 'var(--text-main)' },
    chartHint: { display: 'block', marginTop: 4, fontSize: 13, color: 'var(--text-muted)' },
    chartBody: { padding: 16 },
};

export default AdminAnalyticsPage;
