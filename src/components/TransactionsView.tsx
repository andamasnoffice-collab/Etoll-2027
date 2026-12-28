import React from 'react';
import { ArrowUpDown, ExternalLink, FileImage, Lock, Search, X } from 'lucide-react';
import type { PublicTransaction, Transaction } from '../types/rekaptoll';
import {
  formatDateIndo,
  formatRupiah,
  getGoogleDriveDirectImageUrl,
  getMonthLabelIndo,
} from '../utils/formatters';

interface TransactionsViewProps {
  selectedMonth: string;
  isAdmin: boolean;
  loading: boolean;
  publicTransactions: PublicTransaction[];
  adminTransactions: Transaction[];
}

type SortKey = 'date' | 'label' | 'bank' | 'amount';

export function TransactionsView({
  selectedMonth,
  isAdmin,
  loading,
  publicTransactions,
  adminTransactions,
}: TransactionsViewProps) {
  const [searchQuery, setSearchQuery] = React.useState('');
  const [bankFilter, setBankFilter] = React.useState('ALL');
  const [sortKey, setSortKey] = React.useState<SortKey>('date');
  const [sortDir, setSortDir] = React.useState<'asc' | 'desc'>('desc');
  const [inspectingTx, setInspectingTx] = React.useState<Transaction | null>(null);

  const unifiedRows = React.useMemo(() => {
    if (isAdmin) {
      return adminTransactions.map((tx) => ({
        id: tx.id,
        date: tx.date,
        label: tx.merchant,
        cardDisplay: tx.etollNumber,
        invoiceDisplay: tx.invoiceNumber,
        bank: tx.bank,
        source: tx.source,
        amount: tx.amount,
        hasReceipt: Boolean(tx.gdriveUrl),
        rawAdmin: tx,
      }));
    }
    return publicTransactions.map((tx) => ({
      id: tx.id,
      date: tx.date,
      label: tx.driverLabel,
      cardDisplay: tx.maskedCard,
      invoiceDisplay: tx.invoiceMasked,
      bank: tx.bank,
      source: tx.source,
      amount: tx.amount,
      hasReceipt: false,
      rawAdmin: null as Transaction | null,
    }));
  }, [isAdmin, adminTransactions, publicTransactions]);

  const availableBanks = React.useMemo(() => {
    return Array.from(new Set(unifiedRows.map((r) => r.bank).filter(Boolean))).sort();
  }, [unifiedRows]);

  const filtered = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = unifiedRows.filter((row) => {
      if (bankFilter !== 'ALL' && row.bank !== bankFilter) return false;
      if (!q) return true;
      return (
        row.label.toLowerCase().includes(q) ||
        row.cardDisplay.toLowerCase().includes(q) ||
        row.invoiceDisplay.toLowerCase().includes(q) ||
        row.bank.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'amount') cmp = a.amount - b.amount;
      else if (sortKey === 'date') cmp = a.date.localeCompare(b.date);
      else if (sortKey === 'label') cmp = a.label.localeCompare(b.label, 'id');
      else cmp = a.bank.localeCompare(b.bank, 'id');
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [unifiedRows, searchQuery, bankFilter, sortKey, sortDir]);

  const stats = React.useMemo(() => {
    const total = filtered.reduce((s, r) => s + r.amount, 0);
    const count = filtered.length;
    const avg = count > 0 ? total / count : 0;
    const max = count > 0 ? Math.max(...filtered.map((r) => r.amount)) : 0;
    return { total, count, avg, max };
  }, [filtered]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'amount' || key === 'date' ? 'desc' : 'asc');
    }
  };

  return (
    <div className="space-y-5">
      {!isAdmin && (
        <div className="flex items-start gap-3 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-xs text-slate-600 dark:text-slate-400">
          <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <p>
            Anda berada pada <strong className="text-slate-900 dark:text-slate-100">Mode Tamu</strong>. Nomor kartu dan nomor invoice ditampilkan tersamar, serta tautan foto struk disembunyikan untuk menjaga keamanan data.
          </p>
        </div>
      )}

      {/* Filter Summary Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Total Terfilter</p>
          <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {formatRupiah(stats.total)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Jumlah Transaksi</p>
          <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {stats.count}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Rata-Rata / Struk</p>
          <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {formatRupiah(stats.avg)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-3">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Nominal Tertinggi</p>
          <p className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {formatRupiah(stats.max)}
          </p>
        </div>
      </div>

      {/* Main Table Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Riwayat Transaksi {getMonthLabelIndo(selectedMonth)}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isAdmin
                ? 'Klik baris untuk melihat detail transaksi dan bukti struk.'
                : 'Tampilan baca-saja tersamar dari koleksi publik Firestore.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari pengemudi, kartu..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 w-full sm:w-52"
              />
            </div>

            <select
              value={bankFilter}
              onChange={(e) => setBankFilter(e.target.value)}
              aria-label="Filter bank penerbit"
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
            >
              <option value="ALL">Semua Bank</option>
              {availableBanks.map((bank) => (
                <option key={bank} value={bank}>
                  {bank}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left text-xs border-collapse min-w-[720px]">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 font-semibold">
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('date')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    <span>Tanggal</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('label')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    <span>Pengemudi / Unit</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4">Nomor Kartu</th>
                <th className="py-2.5 px-4">Invoice</th>
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('bank')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    <span>Bank</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                {isAdmin && <th className="py-2.5 px-4 text-center">Struk</th>}
                <th className="py-2.5 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('amount')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    <span>Nominal</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td colSpan={isAdmin ? 7 : 6} className="py-3 px-4">
                      <div className="h-4 bg-slate-100 dark:bg-slate-800 rounded w-full" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={isAdmin ? 7 : 6}
                    className="py-12 px-4 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    Tidak ada transaksi yang cocok pada periode {getMonthLabelIndo(selectedMonth)}.
                  </td>
                </tr>
              ) : (
                filtered.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => isAdmin && row.rawAdmin && setInspectingTx(row.rawAdmin)}
                    className={`transition-colors ${
                      isAdmin && row.rawAdmin
                        ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        : ''
                    }`}
                  >
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {formatDateIndo(row.date)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                      {row.label}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.cardDisplay}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {row.invoiceDisplay}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {row.bank}
                    </td>
                    {isAdmin && (
                      <td className="py-2.5 px-4 text-center whitespace-nowrap">
                        {row.hasReceipt ? (
                          <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 font-medium">
                            <FileImage className="w-3.5 h-3.5" />
                            <span>Ada</span>
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatRupiah(row.amount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Admin Inspect Modal */}
      {isAdmin && inspectingTx && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Detail Transaksi & Bukti Struk
              </h3>
              <button
                type="button"
                onClick={() => setInspectingTx(null)}
                aria-label="Tutup modal"
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <dl className="divide-y divide-slate-200 dark:divide-slate-800">
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Pengemudi / Unit</dt>
                  <dd className="font-semibold text-slate-900 dark:text-slate-100">
                    {inspectingTx.merchant}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Nomor Kartu e-Toll</dt>
                  <dd className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {inspectingTx.etollNumber}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Nomor Invoice</dt>
                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {inspectingTx.invoiceNumber}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Tanggal</dt>
                  <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {formatDateIndo(inspectingTx.date)}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Nominal</dt>
                  <dd className="font-mono tabular-nums text-base font-bold text-blue-700 dark:text-blue-400">
                    {formatRupiah(inspectingTx.amount)}
                  </dd>
                </div>
              </dl>

              {inspectingTx.gdriveUrl ? (
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <img
                    src={getGoogleDriveDirectImageUrl(inspectingTx.gdriveUrl)}
                    alt={`Struk ${inspectingTx.invoiceNumber}`}
                    referrerPolicy="no-referrer"
                    className="max-h-60 mx-auto rounded-lg border border-slate-200 dark:border-slate-700 object-contain"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                  <a
                    href={inspectingTx.gdriveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Buka Bukti di Google Drive</span>
                  </a>
                </div>
              ) : (
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] text-center text-slate-500 dark:text-slate-400">
                  Belum ada tautan Google Drive pada transaksi ini.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
