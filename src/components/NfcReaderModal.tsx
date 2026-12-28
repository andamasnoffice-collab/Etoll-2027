import React from 'react';
import { Nfc, X } from 'lucide-react';
import type { CardRecord, PublicTransaction, Transaction } from '../types/rekaptoll';
import { formatRupiah, getMonthLabelIndo, maskCardNumber } from '../utils/formatters';

interface NfcReaderModalProps {
  isAdmin: boolean;
  selectedMonth: string;
  cards: CardRecord[];
  adminTransactions: Transaction[];
  publicTransactions: PublicTransaction[];
  onClose: () => void;
}

export function NfcReaderModal({
  isAdmin,
  selectedMonth,
  cards,
  adminTransactions,
  publicTransactions,
  onClose,
}: NfcReaderModalProps) {
  const nfcSupported = typeof window !== 'undefined' && 'NDEFReader' in window;
  const [status, setStatus] = React.useState(
    nfcSupported
      ? 'Aktifkan sensor NFC lalu tempelkan kartu e-Toll di bagian belakang perangkat Android.'
      : 'Perangkat ini tidak mendukung Web NFC. Gunakan simulasi pembacaan kartu.'
  );
  const [scanning, setScanning] = React.useState(false);
  const [matched, setMatched] = React.useState<{
    label: string;
    cardText: string;
    nopol: string;
    total: number;
    count: number;
  } | null>(null);

  const lookupByUidOrCard = (uidRaw: string, fallbackDigits = '') => {
    const cleanUid = uidRaw.replace(/:/g, '').toUpperCase();
    if (isAdmin && cards.length > 0) {
      const card =
        cards.find(
          (c) =>
            (cleanUid && c.nfcUid.replace(/:/g, '').toUpperCase() === cleanUid) ||
            (fallbackDigits && c.number.replace(/\D/g, '') === fallbackDigits)
        ) || null;
      if (card) {
        const digits = card.number.replace(/\D/g, '');
        const txs = adminTransactions.filter(
          (t) => t.etollNumber.replace(/\D/g, '') === digits
        );
        setMatched({
          label: card.label || 'Belum dipasangkan',
          cardText: card.number,
          nopol: card.nopol || '—',
          total: txs.reduce((s, t) => s + t.amount, 0),
          count: txs.length,
        });
        setStatus(`Kartu terdeteksi: ${card.label}`);
        return;
      }
    }

    if (!isAdmin && publicTransactions.length > 0) {
      const last4 = fallbackDigits.slice(-4);
      const txs = last4
        ? publicTransactions.filter((t) => t.maskedCard.endsWith(last4))
        : publicTransactions;
      const sample = txs[0];
      if (sample) {
        setMatched({
          label: sample.driverLabel,
          cardText: sample.maskedCard,
          nopol: 'Disamarkan (Mode Tamu)',
          total: txs.reduce((s, t) => s + t.amount, 0),
          count: txs.length,
        });
        setStatus('Kartu tersamar terdeteksi pada Mode Tamu.');
        return;
      }
    }

    setMatched(null);
    setStatus(`Kartu baru terdeteksi (UID: ${uidRaw || 'tidak diketahui'}).`);
  };

  const abortControllerRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const handleStartNfc = async () => {
    if (!nfcSupported) return;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const Reader = (
        window as unknown as {
          NDEFReader: new () => {
            scan: (options?: { signal?: AbortSignal }) => Promise<void>;
            onreading: ((ev: { serialNumber?: string }) => void) | null;
          };
        }
      ).NDEFReader;
      const ndef = new Reader();
      await ndef.scan({ signal: controller.signal });
      setScanning(true);
      setStatus('Sensor NFC aktif. Tempelkan kartu e-Toll...');
      ndef.onreading = (event) => {
        lookupByUidOrCard(event.serialNumber || '');
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setScanning(false);
      setStatus(`Gagal mengaktifkan NFC: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSimulate = () => {
    if (isAdmin && cards.length > 0) {
      const chosen = cards[Math.floor(Math.random() * cards.length)];
      lookupByUidOrCard(chosen.nfcUid || '04A2B3C4D5E6', chosen.number.replace(/\D/g, ''));
      return;
    }
    if (publicTransactions.length > 0) {
      const chosen = publicTransactions[Math.floor(Math.random() * publicTransactions.length)];
      lookupByUidOrCard('SIMULATED', chosen.maskedCard.replace(/\D/g, ''));
      return;
    }
    setStatus('Belum ada data kartu pada periode ini untuk disimulasikan.');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4 no-print">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Nfc className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Web NFC Reader
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup NFC Reader"
            className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] text-center space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">{status}</p>
            <div className="flex flex-col gap-2 pt-2">
              {nfcSupported && (
                <button
                  type="button"
                  onClick={handleStartNfc}
                  disabled={scanning}
                  className="w-full py-2 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                >
                  {scanning ? 'Sensor NFC Siap Membaca...' : 'Aktifkan Sensor NFC HP'}
                </button>
              )}
              <button
                type="button"
                onClick={handleSimulate}
                className="w-full py-2 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors"
              >
                Simulasi Tap Kartu
              </button>
            </div>
          </div>

          {matched && (
            <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              <p className="text-slate-500 dark:text-slate-400">
                Hasil pembacaan ({getMonthLabelIndo(selectedMonth)})
              </p>
              <p className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-slate-100">
                {isAdmin ? matched.cardText : maskCardNumber(matched.cardText)}
              </p>
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                {matched.label} · {matched.nopol}
              </p>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">
                  Pemakaian ({matched.count} transaksi)
                </span>
                <span className="font-mono tabular-nums font-bold text-base text-blue-700 dark:text-blue-400">
                  {formatRupiah(matched.total)}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
