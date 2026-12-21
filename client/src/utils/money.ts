/** Fees are recorded in Indian rupees; format every amount the same way (matches the PDF receipt). */
export const formatMoney = (value: number | string | null | undefined, opts: { decimals?: boolean } = {}) => {
    const n = Number(value || 0);
    const decimals = opts.decimals ?? !Number.isInteger(n);
    return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: decimals ? 2 : 0, maximumFractionDigits: 2 })}`;
};

/** Short axis label: ₹1.2L for lakhs, ₹45k for thousands. */
export const formatMoneyShort = (value: number) => {
    if (value >= 100000) return `₹${(value / 100000).toFixed(1).replace(/\.0$/, '')}L`;
    if (value >= 1000) return `₹${(value / 1000).toFixed(0)}k`;
    return `₹${value}`;
};
