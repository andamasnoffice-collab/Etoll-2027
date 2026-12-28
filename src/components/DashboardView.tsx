import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Database, Upload } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import type { MonthlySummary } from '../types/rekaptoll';
import { formatDateIndo, formatRupiah, getMonthLabelIndo } from '../utils/formatters';

interface DashboardViewProps {
  selectedMonth: string;
  summary: MonthlySummary | null;
  loading: boolean;
  isAdmin: boolean;
  seeding: boolean;
  onSeedSample: () => void;
  onGoToBackup: () => void;
  onGoToTransactions: () => void;
}

type ChartView = 'DRIVER' | 'BANK' | 'TIMELINE';

const BANK_COLORS: Record<string, string> = {
  BCA: '#0284C7',
  Mandiri: '#1D4ED8',
  BRI: '#0F766E',
  BNI: '#D97706',
  'Bank DKI': '#16A34A',
};

export function DashboardView({
  selectedMonth,
  summary,
  loading,
  isAdmin,
  seeding,
  onSeedSample,
  onGoToBackup,
  onGoToTransactions,
}: DashboardViewProps) {
  const { theme } = useTheme();
  const [chartView, setChartView] = React.useState<ChartView>('DRIVER');

  const isDark = theme === 'dark';
  const gridColor = isDark ? '#1E293B' : '#E2E8F0';
  const tickColor = isDark ? '#94A3B8' : '#64748B';
  const tooltipBg = isDark ? '#111827' : '#FFFFFF';
  const tooltipBorder = isDark ? '#334155' : '#E2E8F0';

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]"
            />
          ))}
        </div>
        <div className="h-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]" />
      </div>
    );
  }

  if (!summary || (summary.transactionCount === 0 && summary.depositTotal === 0 && summary.openingBalance === 0)) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 sm:p-12 text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 dark:text-slate-400">
          <Database className="w-6 h-6" />
        </div>
        <div className="space-y-1.5 max-w-lg mx-auto">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Belum ada ringkasan periode {getMonthLabelIndo(selectedMonth)}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {isAdmin
              ? 'Database Cloud Firestore baru siap digunakan. Anda dapat mengimpor file backup JSON (termasuk backup RTDB RekapToll lama) atau memuat contoh data awal untuk meninjau dasbor dan cetak SPJ.'
              : 'Data publik untuk periode ini belum dipublikasikan oleh Admin. Silakan pilih periode lain atau masuk sebagai Admin.'}
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onGoToBackup}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-sm font-semibold transition-colors"
            >
              <Upload className="w-4 h-4" />
              <span>Impor Backup JSON</span>
            </button>
            <button
              type="button"
              onClick={onSeedSample}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-sm font-semibold transition-colors"
            >
              <span>{seeding ? 'Memuat contoh...' : 'Muat Contoh Data'}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  const totalAvailable = summary.openingBalance + summary.depositTotal;
  const absorption =
    totalAvailable > 0 ? Math.min(100, Math.round((summary.spendingTotal / totalAvailable) * 100)) : 0;
  const avgPerDriver =
    summary.activeDriverCount > 0 ? summary.spendingTotal / summary.activeDriverCount : 0;

  const bankData = Object.values(summary.bankTotals || {}).sort((a, b) => b.total - a.total);
  const dailyData = Object.entries(summary.dailyTotals || {})
    .map(([date, item]) => ({
      date,
      label: date.slice(-2),
      total: item.total,
      count: item.count,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const driverData = [...(summary.driverSummaries || [])].sort((a, b) => b.total - a.total);

  return (
    <div className="space-y-6">
      {/* KPI Row — Single elevation flat bordered panels */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Realisasi e-Toll
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 tracking-tight">
            {formatRupiah(summary.spendingTotal)}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {summary.transactionCount} transaksi tercatat
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Dana Tersedia
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 tracking-tight">
            {formatRupiah(totalAvailable)}
          </p>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span>Awal {formatRupiah(summary.openingBalance)}</span>
              <span>{absorption}% terpakai</span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-transform ${
                  absorption >= 100
                    ? 'bg-red-600'
                    : absorption >= 80
                    ? 'bg-amber-600'
                    : 'bg-blue-700 dark:bg-blue-500'
                }`}
                style={{ width: `${Math.min(100, absorption)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {summary.closingBalance >= 0 ? 'Sisa Saldo Kasbon' : 'Kurang Bayar (Reimburse)'}
          </p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${
              summary.closingBalance >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {formatRupiah(Math.abs(summary.closingBalance))}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Status: {summary.closingBalance >= 0 ? 'Saldo aman' : 'Perlu penggantian'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Armada / Driver Aktif
          </p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 tracking-tight">
            {summary.activeDriverCount}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Rata-rata {formatRupiah(avgPerDriver)}
          </p>
        </div>
      </section>

      {/* Analytics Panel */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Distribusi Penggunaan Anggaran
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Periode {getMonthLabelIndo(selectedMonth)} · Deposit bulan ini{' '}
              <span className="font-mono tabular-nums">{formatRupiah(summary.depositTotal)}</span>
            </p>
          </div>

          <div
            className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start sm:self-auto max-w-full overflow-x-auto"
            role="tablist"
            aria-label="Mode tampilan analitik"
          >
            {(
              [
                ['DRIVER', 'Per Driver'],
                ['BANK', 'Bank Penerbit'],
                ['TIMELINE', 'Tren Harian'],
              ] as Array<[ChartView, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={chartView === key}
                onClick={() => setChartView(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartView === key
                    ? 'bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {chartView === 'DRIVER' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={driverData.slice(0, 8)}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fill: tickColor, fontSize: 11 }}
                    tickFormatter={(v) => `${Math.round(Number(v) / 1000000)}jt`}
                  />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={120}
                    tick={{ fill: tickColor, fontSize: 11 }}
                    tickFormatter={(v: string) => (v.length > 16 ? `${v.slice(0, 15)}…` : v)}
                  />
                  <Tooltip
                    formatter={(val) => formatRupiah(Number(val))}
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      borderColor: tooltipBorder,
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="total"
                    fill={isDark ? '#3B82F6' : '#1D4ED8'}
                    radius={[0, 4, 4, 0]}
                    barSize={18}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="lg:col-span-5 divide-y divide-slate-200 dark:divide-slate-800 max-h-72 overflow-y-auto custom-scrollbar pr-1">
              {driverData.map((drv, idx) => {
                const share =
                  summary.spendingTotal > 0
                    ? ((drv.total / summary.spendingTotal) * 100).toFixed(1)
                    : '0.0';
                return (
                  <div
                    key={drv.key}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {idx + 1}. {drv.label}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {drv.maskedCard} · {drv.count} tx
                      </p>
                    </div>
                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {formatRupiah(drv.total)}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{share}%</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {chartView === 'BANK' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-6 h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={bankData} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="bank" tick={{ fill: tickColor, fontSize: 12 }} />
                  <YAxis
                    tick={{ fill: tickColor, fontSize: 11 }}
                    tickFormatter={(v) => `${Math.round(Number(v) / 1000000)}jt`}
                  />
                  <Tooltip
                    formatter={(val) => formatRupiah(Number(val))}
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      borderColor: tooltipBorder,
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="total" radius={[4, 4, 0, 0]} barSize={44}>
                    {bankData.map((entry) => (
                      <Cell key={entry.bank} fill={BANK_COLORS[entry.bank] || '#1D4ED8'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="lg:col-span-6 divide-y divide-slate-200 dark:divide-slate-800">
              {bankData.map((b) => {
                const share =
                  summary.spendingTotal > 0
                    ? ((b.total / summary.spendingTotal) * 100).toFixed(1)
                    : '0.0';
                return (
                  <div
                    key={b.bank}
                    className="py-3 flex items-center justify-between gap-4 text-sm"
                  >
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{b.label}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {b.count} transaksi · {share}% porsi
                      </p>
                    </div>
                    <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {formatRupiah(b.total)}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {chartView === 'TIMELINE' && (
          <div className="space-y-4">
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyData} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: tickColor, fontSize: 11 }} />
                  <YAxis
                    tick={{ fill: tickColor, fontSize: 11 }}
                    tickFormatter={(v) => `${Math.round(Number(v) / 1000000)}jt`}
                  />
                  <Tooltip
                    labelFormatter={(_l, payload) =>
                      payload?.[0]?.payload?.date ? formatDateIndo(payload[0].payload.date) : ''
                    }
                    formatter={(val) => formatRupiah(Number(val))}
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      borderColor: tooltipBorder,
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="total"
                    fill={isDark ? '#10B981' : '#16A34A'}
                    radius={[4, 4, 0, 0]}
                    barSize={24}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onGoToTransactions}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline"
              >
                <span>Lihat seluruh rincian transaksi</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
