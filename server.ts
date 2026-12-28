import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface ServerTelegramEvent {
  id: string;
  eventType: string;
  summary: string;
  status: 'sent' | 'received' | 'error' | 'info';
  timestamp: string;
}

const recentEvents: ServerTelegramEvent[] = [];

function recordEvent(eventType: string, summary: string, status: ServerTelegramEvent['status']) {
  recentEvents.unshift({
    id: `srv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    eventType: eventType.slice(0, 60),
    summary: summary.slice(0, 280),
    status,
    timestamp: new Date().toISOString(),
  });
  if (recentEvents.length > 30) {
    recentEvents.length = 30;
  }
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function callTelegramApi(method: string, payload?: Record<string, unknown>) {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN belum dikonfigurasi di server.');
  }
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      method: payload ? 'POST' : 'GET',
      headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: controller.signal,
    });
    const json = (await response.json()) as { ok?: boolean; result?: unknown; description?: string };
    if (!response.ok || !json.ok) {
      throw new Error(json.description || `Telegram API HTTP ${response.status}`);
    }
    return json.result;
  } finally {
    clearTimeout(timeout);
  }
}

const notifySchema = z.object({
  message: z.string().trim().min(1, 'Pesan wajib diisi.').max(3000, 'Pesan terlalu panjang.'),
  monthKey: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

const webhookUpdateSchema = z.object({
  update_id: z.number().optional(),
  message: z
    .object({
      message_id: z.number().optional(),
      text: z.string().max(4000).optional(),
      caption: z.string().max(4000).optional(),
      chat: z.object({ id: z.union([z.number(), z.string()]) }).optional(),
    })
    .optional(),
});

let cachedBotUsername: string | null = null;
let cachedBotCheckedAt = 0;
const notifyTimestamps: number[] = [];
const NOTIFY_MAX_PER_MINUTE = 5;

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'rekaptoll-uns' });
  });

  app.get('/api/telegram/status', async (_req, res) => {
    const tokenConfigured = Boolean((process.env.TELEGRAM_BOT_TOKEN || '').trim());
    const webhookSecretConfigured = Boolean((process.env.TELEGRAM_WEBHOOK_SECRET || '').trim());
    const adminChatConfigured = Boolean((process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim());
    const baseUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    const webhookUrl = baseUrl ? `${baseUrl}/api/telegram/webhook` : '/api/telegram/webhook';

    let botUsername: string | null = cachedBotUsername;
    if (tokenConfigured && Date.now() - cachedBotCheckedAt > 60_000) {
      try {
        const me = (await callTelegramApi('getMe')) as { username?: string };
        botUsername = me?.username || null;
        cachedBotUsername = botUsername;
        cachedBotCheckedAt = Date.now();
      } catch (err) {
        botUsername = null;
        recordEvent('status_check', err instanceof Error ? err.message : 'Gagal memeriksa bot Telegram', 'error');
      }
    }

    res.json({
      tokenConfigured,
      webhookSecretConfigured,
      adminChatConfigured,
      webhookUrl,
      botUsername,
      eventsCount: recentEvents.length,
    });
  });

  app.get('/api/telegram/events', (_req, res) => {
    res.json({ events: recentEvents });
  });

  app.post('/api/telegram/notify', async (req, res) => {
    const requestedWith = String(req.headers['x-requested-with'] || '');
    if (requestedWith !== 'RekapToll-UNS') {
      return res.status(403).json({ error: 'Permintaan ditolak (header verifikasi tidak valid).' });
    }
    const origin = String(req.headers.origin || '');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    if (origin && host) {
      try {
        if (new URL(origin).host !== host) {
          return res.status(403).json({ error: 'Origin permintaan tidak diizinkan.' });
        }
      } catch {
        return res.status(403).json({ error: 'Origin tidak valid.' });
      }
    }
    const now = Date.now();
    while (notifyTimestamps.length > 0 && now - notifyTimestamps[0] > 60_000) {
      notifyTimestamps.shift();
    }
    if (notifyTimestamps.length >= NOTIFY_MAX_PER_MINUTE) {
      return res.status(429).json({ error: 'Terlalu banyak notifikasi. Coba lagi dalam 1 menit.' });
    }
    notifyTimestamps.push(now);

    const parsed = notifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Payload tidak valid.' });
    }

    const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const chatId = (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
    if (!token || !chatId) {
      return res.status(503).json({
        error: 'Variabel TELEGRAM_BOT_TOKEN dan TELEGRAM_ADMIN_CHAT_ID belum diatur di panel Secrets server.',
      });
    }

    try {
      const result = (await callTelegramApi('sendMessage', {
        chat_id: chatId,
        text: parsed.data.message,
        disable_web_page_preview: true,
      })) as { message_id?: number };

      recordEvent(
        'notify',
        `Notifikasi terkirim${parsed.data.monthKey ? ` (${parsed.data.monthKey})` : ''}`,
        'sent'
      );
      return res.json({ ok: true, messageId: result?.message_id ?? null });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengirim pesan Telegram.';
      recordEvent('notify', message, 'error');
      return res.status(502).json({ error: message });
    }
  });

  app.post('/api/telegram/webhook', async (req, res) => {
    const expectedSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    if (!expectedSecret) {
      return res.status(503).json({
        error: 'TELEGRAM_WEBHOOK_SECRET belum dikonfigurasi pada server.',
      });
    }

    const receivedSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (!receivedSecret || !safeEqual(receivedSecret, expectedSecret)) {
      recordEvent('webhook_auth', 'Permintaan webhook ditolak: secret token tidak cocok.', 'error');
      return res.status(401).json({ error: 'Unauthorized webhook token.' });
    }

    const parsed = webhookUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid Telegram update payload.' });
    }

    const msg = parsed.data.message;
    const text = (msg?.text || msg?.caption || '').trim();
    const command = text.startsWith('/') ? text.split(/\s+/)[0].toLowerCase() : 'message';

    recordEvent('webhook', `Update diterima (${command})`, 'received');

    if (msg?.chat?.id && (process.env.TELEGRAM_BOT_TOKEN || '').trim()) {
      let reply =
        'RekapToll UNS Bot terhubung. Gunakan /status untuk info sistem atau /format untuk contoh payload pencatatan Firestore.';
      if (command === '/status') {
        reply = 'Status: Webhook RekapToll UNS aktif dan terverifikasi. Data publik Mode Tamu dipisahkan dari koleksi privat Admin.';
      } else if (command === '/format') {
        reply =
          'Format data Cloud Firestore:\n1. transactions (privat admin)\n2. publicTransactions (tersamar untuk tamu)\n3. monthlySummaries (ringkasan KPI bulanan)\n4. depositHistory (riwayat kasbon)';
      }

      try {
        await callTelegramApi('sendMessage', {
          chat_id: msg.chat.id,
          text: reply,
          disable_web_page_preview: true,
        });
      } catch (err) {
        recordEvent('webhook_reply', err instanceof Error ? err.message : 'Gagal membalas pesan.', 'error');
      }
    }

    return res.json({ ok: true });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RekapToll UNS server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
