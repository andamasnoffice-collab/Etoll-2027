import React from 'react';
import { Download, RefreshCw, Upload } from 'lucide-react';
import {
  exportFirestoreBackup,
  importParsedBackupToFirestore,
  parseBackupFileJson,
  recalculateAndPublishSummaries,
  type ParsedBackupPayload,
} from '../services/firestoreService';

interface BackupRestoreViewProps {
  onDataChanged: () => Promise<void>;
  onSeedSample: () => Promise<void>;
  seeding: boolean;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

function downloadJson(payload: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function BackupRestoreView({
  onDataChanged,
  onSeedSample,
  seeding,
  onNotify,
}: BackupRestoreViewProps) {
  const [busy, setBusy] = React.useState(false);
  const [parsed, setParsed] = React.useState<ParsedBackupPayload | null>(null);
  const [fileName, setFileName] = React.useState('');

  const handleDownloadBackup = async () => {
    setBusy(true);
    try {
      const snapshot = await exportFirestoreBackup();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      downloadJson(snapshot, `rekaptoll-firestore-backup-${stamp}.json`);
      onNotify('Backup JSON Firestore berhasil diunduh.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal membuat backup.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setParsed(null);
    setFileName('');
    if (!file) return;

    try {
      if (!/\.json$/i.test(file.name)) {
        throw new Error('Pilih file berekstensi .json.');
      }
      if (file.size > 40 * 1024 * 1024) {
        throw new Error('Ukuran file maksimal 40 MB.');
      }
      const raw = JSON.parse(await file.text());
      const result = parseBackupFileJson(raw);
      setParsed(result);
      setFileName(file.name);
      onNotify(
        `File valid (${
          result.sourceFormat === 'rtdb-legacy-v1'
            ? 'Konverter RTDB lama terdeteksi'
            : 'Backup Firestore v2'
        }). Belum ada data diubah.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'File backup ditolak.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleImport = async () => {
    if (!parsed || busy) return;
    setBusy(true);
    try {
      // Automatic safety backup before modifying Firestore
      const safety = await exportFirestoreBackup();
      downloadJson(
        safety,
        `rekaptoll-safety-before-import-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
      );

      const res = await importParsedBackupToFirestore(parsed);
      setParsed(null);
      setFileName('');
      await onDataChanged();
      onNotify(
        `Impor selesai: ${res.transactionsPublished} transaksi & ${res.monthsPublished} ringkasan bulan dipublikasikan.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impor backup gagal.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRecalculate = async () => {
    setBusy(true);
    try {
      const res = await recalculateAndPublishSummaries();
      await onDataChanged();
      onNotify(
        `Sinkronisasi selesai: ${res.monthsPublished} bulan & ${res.transactionsPublished} transaksi tersamar diperbarui.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghitung ulang saldo.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Backup & Publikasi Ringkasan Mode Tamu
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Unduh salinan JSON penuh dari Firestore atau hitung ulang ringkasan bulanan agar koleksi publik Mode Tamu selalu sinkron.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={handleDownloadBackup}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Download Backup JSON</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleRecalculate}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            <span>Hitung Ulang & Publikasi Mode Tamu</span>
          </button>

          <button
            type="button"
            disabled={busy || seeding}
            onClick={onSeedSample}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold transition-colors"
          >
            <span>{seeding ? 'Memuat...' : 'Muat Contoh Data'}</span>
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Impor Backup JSON atau Migrasi dari RTDB Lama
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Mendukung file backup Firestore v2 maupun file backup RTDB <code className="font-mono">rekaptoll-production</code> v1. Sistem otomatis mengunduh <em>safety backup</em> sebelum menulis.
          </p>
        </div>

        <label className="block border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 text-center cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors">
          <Upload className="w-6 h-6 mx-auto text-slate-400 mb-2" />
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Pilih file backup JSON (.json)
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Data gambar Base64 lama otomatis disaring agar tidak melanggar batas dokumen Firestore.
          </p>
          <input type="file" accept=".json,application/json" onChange={handleFileChange} className="hidden" />
        </label>

        {parsed && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] space-y-3 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                File siap diimpor: {fileName}
              </p>
              <span className="text-slate-500 font-mono">
                Format: {parsed.sourceFormat === 'rtdb-legacy-v1' ? 'RTDB Lama (v1)' : 'Firestore (v2)'}
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-400 font-mono tabular-nums">
              {parsed.counts.months} bulan · {parsed.counts.transactions} transaksi ·{' '}
              {parsed.counts.cards} kartu · {parsed.counts.drivers} driver ·{' '}
              {parsed.counts.vehicles} kendaraan · {parsed.counts.deposits} setoran
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={handleImport}
                className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold"
              >
                {busy ? 'Mengimpor...' : 'Mulai Impor & Publikasikan'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setParsed(null);
                  setFileName('');
                }}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Batalkan
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
