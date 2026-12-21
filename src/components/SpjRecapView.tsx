import React from 'react';
import * as XLSX from 'xlsx';
import { Download, Printer, Save } from 'lucide-react';
import type {
  CardRecord,
  DepositEntry,
  SpjProfile,
  SpjSortOption,
  Transaction,
} from '../types/rekaptoll';
import {
  detectBankFromCardNumber,
  formatCardNumber,
  formatRupiah,
  getMonthLabelIndo,
  sanitizeCsvCell,
  terbilangRupiah,
} from '../utils/formatters';
import { saveSpjProfile } from '../services/firestoreService';
import { SpjPrintModal } from './SpjPrintModal';

interface SpjRecapViewProps {
  selectedMonth: string;
  transactions: Transaction[];
  cards: CardRecord[];
  deposits: DepositEntry[];
  openingBalance: number;
  spjProfile: SpjProfile;
  onProfileSaved: (profile: SpjProfile) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function SpjRecapView({
  selectedMonth,
  transactions,
  cards,
  deposits,
  openingBalance,
  spjProfile,
  onProfileSaved,
  onNotify,
}: SpjRecapViewProps) {
  const [draft, setDraft] = React.useState<SpjProfile>(spjProfile);
  const [saving, setSaving] = React.useState(false);
  const [spjSortBy, setSpjSortBy] = React.useState<SpjSortOption>('total-desc');
  const [showPrintModal, setShowPrintModal] = React.useState(false);

  React.useEffect(() => {
    setDraft(spjProfile);
  }, [spjProfile]);

  const monthDepositsTotal = deposits.reduce((s, d) => s + Number(d.amount || 0), 0);
  const monthSpentTotal = transactions.reduce((s, t) => s + Number(t.amount || 0), 0);
  const totalAvailable = openingBalance + monthDepositsTotal;
  const closingBalance = totalAvailable - monthSpentTotal;

  const sortedDrivers = React.useMemo(() => {
    const map = new Map<
      string,
      { number: string; label: string; nopol: string; bank: string; total: number; count: number; originalIdx: number }
    >();
    cards.forEach((c, idx) => {
      const digits = c.number.replace(/\D/g, '');
      if (digits) {
        map.set(digits, {
          number: formatCardNumber(digits),
          label: c.label || '',
          nopol: c.nopol || '',
          bank: c.bank,
          total: 0,
          count: 0,
          originalIdx: idx,
        });
      }
    });
    transactions.forEach((tx) => {
      const digits = tx.etollNumber.replace(/\D/g, '');
      if (!digits) return;
      if (!map.has(digits)) {
        const detected = detectBankFromCardNumber(digits, tx.merchant);
        map.set(digits, {
          number: formatCardNumber(digits),
          label: tx.merchant || '',
          nopol: '',
          bank: detected.bank,
          total: 0,
          count: 0,
          originalIdx: 9999,
        });
      }
      const entry = map.get(digits)!;
      entry.total += Number(tx.amount || 0);
      entry.count += 1;
    });

    const list = Array.from(map.values()).filter((i) => i.total > 0);
    list.sort((a, b) => {
      if (spjSortBy === 'total-desc') return b.total - a.total;
      if (spjSortBy === 'total-asc') return a.total - b.total;
      if (spjSortBy === 'name-asc') return a.label.localeCompare(b.label, 'id');
      if (spjSortBy === 'nopol-asc') return a.nopol.localeCompare(b.nopol, 'id');
      if (spjSortBy === 'card-asc') return a.number.localeCompare(b.number);
      return a.originalIdx - b.originalIdx;
    });
    return list;
  }, [cards, transactions, spjSortBy]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveSpjProfile(draft);
      onProfileSaved(draft);
      onNotify('Profil pejabat dan administrasi SPJ berhasil disimpan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan profil SPJ.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const rows: unknown[][] = [
      ['SURAT PERTANGGUNGJAWABAN (SPJ) BIAYA OPERASIONAL E-TOLL'],
      [`PERIODE: ${getMonthLabelIndo(selectedMonth)} (${selectedMonth})`],
      ['Unit / Institusi', sanitizeCsvCell(draft.companyName), '', 'Divisi', sanitizeCsvCell(draft.division)],
      ['Penanggung Jawab', sanitizeCsvCell(draft.applicantName), '', 'MAK', sanitizeCsvCell(draft.mak)],
      [''],
      ['RINGKASAN KASBON & REALISASI'],
      ['Saldo Awal', openingBalance],
      ['Total Setoran Bulan Ini', monthDepositsTotal],
      ['Total Dana Tersedia', totalAvailable],
      ['Total Realisasi e-Toll', monthSpentTotal],
      [closingBalance >= 0 ? 'Sisa Saldo Kasbon' : 'Kurang Bayar (Reimburse)', Math.abs(closingBalance)],
      ['Terbilang Realisasi', terbilangRupiah(monthSpentTotal)],
      [''],
      ['REKAPITULASI PENGGUNAAN PER KARTU E-TOLL'],
      ['No', 'Nama Driver', 'No. Polisi', 'Bank', 'Nomor Kartu e-Toll', 'Jumlah Transaksi', 'Total Nominal (Rp)'],
    ];

    sortedDrivers.forEach((d, idx) => {
      rows.push([
        idx + 1,
        sanitizeCsvCell(d.label || 'Belum dipasangkan'),
        sanitizeCsvCell(d.nopol || '-'),
        sanitizeCsvCell(d.bank),
        sanitizeCsvCell(d.number),
        d.count,
        d.total,
      ]);
    });

    rows.push(['', '', '', '', 'TOTAL REALISASI', transactions.length, monthSpentTotal]);

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 6 }, { wch: 28 }, { wch: 16 }, { wch: 14 }, { wch: 24 }, { wch: 16 }, { wch: 20 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Rekap_SPJ_eToll');
    XLSX.writeFile(wb, `Rekap_SPJ_eToll_${selectedMonth}.xlsx`);
    onNotify(`Berkas Excel Rekap_SPJ_eToll_${selectedMonth}.xlsx berhasil diunduh.`, 'success');
  };

  return (
    <div className="space-y-6">
      {/* Header Actions */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Penyusunan SPJ & Surat Perintah Bayar ({getMonthLabelIndo(selectedMonth)})
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Setoran & transaksi masuk melalui alur Bot Telegram; atur profil pejabat dan cetak dokumen resmi di sini.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Ekspor Excel</span>
          </button>
          <button
            type="button"
            onClick={() => setShowPrintModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Buka Dokumen SPJ</span>
          </button>
        </div>
      </section>

      {/* Kasbon Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Saldo Awal</p>
          <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {formatRupiah(openingBalance)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Setoran Bulan Ini (Telegram)</p>
          <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {formatRupiah(monthDepositsTotal)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {closingBalance >= 0 ? 'Sisa Kasbon Akhir' : 'Kurang Bayar'}
          </p>
          <p
            className={`text-lg font-bold font-mono tabular-nums mt-1 ${
              closingBalance >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {formatRupiah(Math.abs(closingBalance))}
          </p>
        </div>
      </section>

      {/* Driver Table Preview */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Daftar Pengemudi & Kartu pada Lampiran SPJ
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Nama driver dan nomor polisi mengikuti pasangan di menu Master Data.
            </p>
          </div>
          <select
            value={spjSortBy}
            onChange={(e) => setSpjSortBy(e.target.value as SpjSortOption)}
            aria-label="Urutan driver SPJ"
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
          >
            <option value="total-desc">Nominal Terbesar</option>
            <option value="total-asc">Nominal Terkecil</option>
            <option value="name-asc">Nama Driver (A-Z)</option>
            <option value="nopol-asc">Nomor Polisi</option>
            <option value="card-asc">Nomor e-Toll</option>
            <option value="master-order">Urutan Master Asli</option>
          </select>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left text-xs border-collapse min-w-[640px]">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold">
                <th className="py-2.5 px-4 w-12 text-center">No</th>
                <th className="py-2.5 px-4">Nomor e-Toll</th>
                <th className="py-2.5 px-4">Nama Driver</th>
                <th className="py-2.5 px-4">No. Polisi</th>
                <th className="py-2.5 px-4 text-right">Total Bulan Ini</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {sortedDrivers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500 dark:text-slate-400">
                    Belum ada transaksi pada periode ini untuk disusun menjadi SPJ.
                  </td>
                </tr>
              ) : (
                sortedDrivers.map((d, idx) => (
                  <tr key={d.number}>
                    <td className="py-2.5 px-4 text-center font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {d.number}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                      {d.label || 'Belum dipasangkan'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-400">
                      {d.nopol || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {formatRupiah(d.total)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Signatories & Document Numbering Form */}
      <form
        onSubmit={handleSaveProfile}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-6"
      >
        <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Konfigurasi 4 Pejabat Penandatangan & Nomor Dokumen
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Tersimpan privat di koleksi spjProfiles Firestore (khusus Admin).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 text-xs">
          {(
            [
              ['Penanggungjawab', 'applicantTitle', 'applicantName', 'applicantNip'],
              ['Kasubdit RT, TU & Logistik', 'kasubditTitle', 'kasubditName', 'kasubditNip'],
              ['Pejabat Pembuat Komitmen', 'ppkTitle', 'ppkName', 'ppkNip'],
              ['Bendahara (BPP)', 'bppTitle', 'bppName', 'bppNip'],
            ] as Array<[string, keyof SpjProfile, keyof SpjProfile, keyof SpjProfile]>
          ).map(([heading, tKey, nKey, nipKey], i) => (
            <div key={heading} className="space-y-2.5">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                0{i + 1}. {heading}
              </p>
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Jabatan</span>
                <input
                  type="text"
                  value={String(draft[tKey] || '')}
                  onChange={(e) => setDraft({ ...draft, [tKey]: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Nama Lengkap</span>
                <input
                  type="text"
                  value={String(draft[nKey] || '')}
                  onChange={(e) => setDraft({ ...draft, [nKey]: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">NIP</span>
                <input
                  type="text"
                  value={String(draft[nipKey] || '')}
                  onChange={(e) => setDraft({ ...draft, [nipKey]: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono tabular-nums"
                />
              </label>
            </div>
          ))}
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <label className="block space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Nomor Bukti</span>
            <input
              type="text"
              value={draft.buktiNo}
              onChange={(e) => setDraft({ ...draft, buktiNo: e.target.value })}
              placeholder="BK-09/2026/01"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Nomor SPBy</span>
            <input
              type="text"
              value={draft.spbyNo}
              onChange={(e) => setDraft({ ...draft, spbyNo: e.target.value })}
              placeholder="104/UN27/SPBY/2026"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Tanggal SPBy</span>
            <input
              type="text"
              value={draft.spbyDate}
              onChange={(e) => setDraft({ ...draft, spbyDate: e.target.value })}
              placeholder="30 September 2026"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Mata Anggaran (MAK)</span>
            <input
              type="text"
              value={draft.mak}
              onChange={(e) => setDraft({ ...draft, mak: e.target.value })}
              placeholder="023.17.WA.525111"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono"
            />
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Profil SPJ'}</span>
          </button>
        </div>
      </form>

      {showPrintModal && (
        <SpjPrintModal
          spjProfile={draft}
          selectedMonth={selectedMonth}
          transactions={transactions}
          cards={cards}
          spjSortBy={spjSortBy}
          onChangeSort={setSpjSortBy}
          onClose={() => setShowPrintModal(false)}
        />
      )}
    </div>
  );
}
