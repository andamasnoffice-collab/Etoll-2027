import React from 'react';
import { Copy, Download, RefreshCw, Send, ShieldCheck, ShieldOff } from 'lucide-react';
import { auth, firebaseConfig } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import {
  BOT_WORKER_UID,
  checkBotWorkerRegistered,
  logTelegramEvent,
  registerBotWorkerAdmin,
  unregisterBotWorkerAdmin,
} from '../services/firestoreService';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  type MonthlySummary,
  type ServerTelegramEvent,
  type TelegramStatus,
} from '../types/rekaptoll';
import { formatRupiah, getMonthLabelIndo } from '../utils/formatters';

interface TelegramViewProps {
  selectedMonth: string;
  summary: MonthlySummary | null;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const WORKER_ENV_ROWS = [
  { name: 'FIREBASE_PROJECT_ID', kind: 'Variable', value: firebaseConfig.projectId },
  { name: 'FIRESTORE_DATABASE_ID', kind: 'Variable', value: firebaseConfig.firestoreDatabaseId },
  { name: 'FIREBASE_WEB_API_KEY', kind: 'Variable', value: firebaseConfig.apiKey },
  { name: 'DEPOSIT_TARGET_ACCOUNT', kind: 'Variable', value: '671001021220533' },
  { name: 'TELEGRAM_BOT_TOKEN', kind: 'Secret', value: 'Dari @BotFather' },
  { name: 'TELEGRAM_ADMIN_CHAT_ID', kind: 'Variable', value: 'ID chat admin Telegram' },
  { name: 'TELEGRAM_WEBHOOK_SECRET', kind: 'Secret', value: 'Token acak verifikasi webhook' },
  { name: 'GEMINI_API_KEY', kind: 'Secret', value: 'Satu atau multi-key dipisah koma' },
  {
    name: 'FIREBASE_SERVICE_ACCOUNT_JSON',
    kind: 'Secret',
    value: 'JSON Service Account milik project Firebase',
  },
  { name: 'GDRIVE_WEBHOOK_URL', kind: 'Variable (Opsional)', value: 'URL Apps Script upload struk' },
  { name: 'GDRIVE_ROOT_FOLDER_ID', kind: 'Variable (Opsional)', value: 'ID folder induk Drive' },
];

const WORKER_BASE_URL = String(import.meta.env.VITE_TELEGRAM_WORKER_URL || '').trim().replace(/\\/+$/, '');

export function TelegramView({ selectedMonth, summary, onNotify }: TelegramViewProps) {
  const { user } = useAuth();

  const workerFetch = React.useCallback(async (path: string, init: RequestInit = {}) => {
    if (!WORKER_BASE_URL) throw new Error('URL Cloudflare Worker belum dikonfigurasi pada GitHub Actions variable CLOUDFLARE_WORKER_URL.');
    if (!user) throw new Error('Sesi login Admin tidak tersedia.');
    const idToken = await user.getIdToken();
    return fetch(`${WORKER_BASE_URL}${path}`, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${idToken}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  }, [user]);
  const isOwner = Boolean(user?.emailVerified && user?.email === BOOTSTRAPPED_ADMIN_EMAIL);

  const [status, setStatus] = React.useState<TelegramStatus | null>(null);
  const [events, setEvents] = React.useState<ServerTelegramEvent[]>([]);
  const [workerRegistered, setWorkerRegistered] = React.useState<boolean | null>(null);
  const [workerBusy, setWorkerBusy] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [sending, setSending] = React.useState(false);
  const [message, setMessage] = React.useState('');

  React.useEffect(() => {
    const label = getMonthLabelIndo(selectedMonth);
    const spent = formatRupiah(summary?.spendingTotal ?? 0);
    const bal = formatRupiah(summary?.closingBalance ?? 0);
    setMessage(
      `RekapToll UNS — Periode ${label}\nRealisasi: ${spent}\nTransaksi: ${
        summary?.transactionCount ?? 0
      }\nSaldo Kasbon: ${bal}`
    );
  }, [selectedMonth, summary]);

  const loadStatus = React.useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, eventsRes, registered] = await Promise.all([
        workerFetch('/api/telegram/status').catch(() => null),
        workerFetch('/api/telegram/events').catch(() => null),
        checkBotWorkerRegistered(),
      ]);
      if (statusRes?.ok && statusRes.headers.get('content-type')?.includes('application/json')) {
        setStatus((await statusRes.json()) as TelegramStatus);
      }
      if (eventsRes?.ok && eventsRes.headers.get('content-type')?.includes('application/json')) {
        const json = (await eventsRes.json()) as { events?: ServerTelegramEvent[] };
        setEvents(json.events || []);
      }
      setWorkerRegistered(registered);
    } catch {
      onNotify('Tidak dapat memuat status integrasi Telegram.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify, workerFetch]);

  React.useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleToggleWorker = async () => {
    if (!isOwner || workerBusy) return;
    setWorkerBusy(true);
    try {
      if (workerRegistered) {
        await unregisterBotWorkerAdmin();
        setWorkerRegistered(false);
        onNotify(`Akses UID ${BOT_WORKER_UID} berhasil dinonaktifkan.`, 'info');
      } else {
        await registerBotWorkerAdmin();
        setWorkerRegistered(true);
        onNotify(`Akses UID ${BOT_WORKER_UID} berhasil diaktifkan di Cloud Firestore.`, 'success');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui izin worker.', 'error');
    } finally {
      setWorkerBusy(false);
    }
  };

  const handleCopyWorkerSource = async () => {
    try {
      const res = await fetch('./rekaptoll-firestore-worker.js');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const code = await res.text();
      await navigator.clipboard.writeText(code);
      onNotify('Kode Cloudflare Worker Firestore berhasil disalin.', 'success');
    } catch {
      onNotify('Gagal menyalin kode Worker. Gunakan tombol Unduh Worker.', 'error');
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setSending(true);
    try {
      const res = await workerFetch('/api/telegram/notify', {
        method: 'POST',
        body: JSON.stringify({ message: message.trim(), monthKey: selectedMonth }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      await logTelegramEvent('notify', `Ringkasan ${selectedMonth} dikirim ke Telegram`, 'sent');
      onNotify('Pesan ringkasan berhasil dikirim ke Telegram.', 'success');
      await loadStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim pesan Telegram.';
      onNotify(msg, 'error');
    } finally {
      setSending(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`${label} berhasil disalin.`, 'success');
    } catch {
      onNotify('Gagal menyalin ke clipboard.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Cloudflare Worker Firestore Edition */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Cloudflare Worker Bot Telegram (Cloud Firestore)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Script <span className="font-mono">worker.js</span> Anda telah dimigrasikan dari Realtime Database lama ke Cloud Firestore baru dengan pemisahan otomatis data penuh Admin (<span className="font-mono">transactions</span>) dan data tersamar Mode Tamu (<span className="font-mono">publicTransactions</span> &amp; <span className="font-mono">monthlySummaries</span>), termasuk <span className="font-mono">/kasbon</span>, kunci duplikat invoice, OCR Gemini multi-key, dan upload Google Drive.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyWorkerSource}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Salin Kode</span>
            </button>
            <a
              href="./rekaptoll-firestore-worker.js"
              download="rekaptoll-firestore-worker.js"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh worker.js</span>
            </a>
          </div>
        </div>

        {/* Worker UID Registration */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120]">
          <div className="space-y-0.5 text-xs">
            <p className="text-slate-500 dark:text-slate-400">
              Otorisasi UID Worker di Firestore (<span className="font-mono">{BOT_WORKER_UID}</span>)
            </p>
            <p
              className={`font-semibold ${
                workerRegistered
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {workerRegistered === null
                ? 'Memeriksa status...'
                : workerRegistered
                ? 'Aktif — Worker diizinkan menulis transaksi, kasbon, sesi & rekap bulanan'
                : 'Belum diaktifkan — Aktifkan sebelum Worker menerima pesan Telegram'}
            </p>
          </div>
          {isOwner && (
            <button
              type="button"
              onClick={handleToggleWorker}
              disabled={workerBusy || workerRegistered === null}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors shrink-0 disabled:opacity-50 ${
                workerRegistered
                  ? 'border border-red-300 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                  : 'bg-emerald-700 hover:bg-emerald-800 text-white'
              }`}
            >
              {workerRegistered ? (
                <>
                  <ShieldOff className="w-3.5 h-3.5" />
                  <span>{workerBusy ? 'Memproses...' : 'Nonaktifkan Akses'}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{workerBusy ? 'Memproses...' : 'Aktifkan UID Worker'}</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Starter Tier Note */}
        <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-lg px-4 py-3 leading-relaxed">
          Catatan Firebase: Apabila project <span className="font-mono">{firebaseConfig.projectId}</span> masih menggunakan paket Starter Tier bawaan AI Studio, pembuatan kunci <span className="font-mono">FIREBASE_SERVICE_ACCOUNT_JSON</span> untuk Cloudflare Worker eksternal memerlukan upgrade project ke Google Cloud berbayar (pay-as-you-go) agar akses IAM dapat dikelola.
        </p>

        {/* Cloudflare Env Vars Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Nama Variabel Cloudflare</th>
                <th className="px-4 py-2.5 font-semibold">Tipe</th>
                <th className="px-4 py-2.5 font-semibold">Nilai / Keterangan</th>
                <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {WORKER_ENV_ROWS.map((row) => (
                <tr key={row.name} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30">
                  <td className="px-4 py-2.5 font-mono text-[11px] font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {row.name}
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {row.kind}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 max-w-xs truncate">
                    {row.value}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {row.kind === 'Variable' && (
                      <button
                        type="button"
                        onClick={() => copyText(row.value, row.name)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Salin</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Server Proxy Configuration Overview */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Status Cloudflare Worker
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Status backend Cloudflare Worker untuk webhook Telegram dan notifikasi dashboard.
            </p>
          </div>
          <button
            type="button"
            onClick={loadStatus}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Periksa Ulang</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
            <p className="text-slate-500 dark:text-slate-400">TELEGRAM_BOT_TOKEN</p>
            <p
              className={`font-semibold ${
                status?.tokenConfigured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {status?.tokenConfigured
                ? `Terpasang${status.botUsername ? ` (@${status.botUsername})` : ''}`
                : 'Belum diatur di Secrets'}
            </p>
          </div>
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
            <p className="text-slate-500 dark:text-slate-400">TELEGRAM_WEBHOOK_SECRET</p>
            <p
              className={`font-semibold ${
                status?.webhookSecretConfigured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {status?.webhookSecretConfigured ? 'Aktif & Terverifikasi' : 'Belum diatur di Secrets'}
            </p>
          </div>
          <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
            <p className="text-slate-500 dark:text-slate-400">TELEGRAM_ADMIN_CHAT_ID</p>
            <p
              className={`font-semibold ${
                status?.adminChatConfigured
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {status?.adminChatConfigured ? 'Terpasang' : 'Belum diatur di Secrets'}
            </p>
          </div>
        </div>
      </section>

      {/* Send Summary Notification */}
      <form
        onSubmit={handleSendTest}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-4"
      >
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Kirim Ringkasan Periode ke Bot Telegram
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Pesan dikirim melalui Cloudflare Worker. Token Telegram tetap tersimpan sebagai Secret di Cloudflare.
          </p>
        </div>
        <textarea
          rows={4}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-blue-600/30"
        />
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={sending || !WORKER_BASE_URL || !status?.tokenConfigured || !status?.adminChatConfigured}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-40 text-white text-xs font-semibold transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{sending ? 'Mengirim...' : 'Kirim ke Telegram'}</span>
          </button>
        </div>
      </form>

      {/* Recent Server Events */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Riwayat Aktivitas Webhook Terbaru
          </h3>
        </div>
        {events.length === 0 ? (
          <p className="p-6 text-xs text-slate-500 dark:text-slate-400 text-center">
            Belum ada riwayat aktivitas yang disediakan Worker. Periksa Cloudflare Workers Logs.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {events.map((ev) => (
              <div key={ev.id} className="px-5 py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {ev.summary}
                  </p>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {ev.eventType} · {new Date(ev.timestamp).toLocaleString('id-ID')}
                  </p>
                </div>
                <span
                  className={`font-semibold shrink-0 ${
                    ev.status === 'error'
                      ? 'text-red-700 dark:text-red-400'
                      : ev.status === 'sent'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {ev.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
