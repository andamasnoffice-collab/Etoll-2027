import telegramWorker from '../public/rekaptoll-firestore-worker.js';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    return { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-max-age': '86400', 'vary': 'Origin' };
  }
  return {};
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

async function verifyOwner(request, env) {
  const header = request.headers.get('Authorization') || '';
  const idToken = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!idToken || !env.FIREBASE_WEB_API_KEY) return false;
  const response = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(env.FIREBASE_WEB_API_KEY), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!response.ok) return false;
  const data = await response.json();
  const user = data.users?.[0];
  return Boolean(user && user.emailVerified === true && String(user.email || '').toLowerCase() === 'andamasnoffice@gmail.com' && !user.disabled);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      if (!cors['access-control-allow-origin']) return new Response('Origin tidak diizinkan.', { status: 403 });
      return new Response(null, { status: 204, headers: cors });
    }

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      return json({ ok: true, service: 'etoll-2027-telegram-worker', timestamp: new Date().toISOString() }, 200, cors);
    }

    if (url.pathname === '/api/telegram/webhook') {
      return telegramWorker.fetch(request, env, ctx);
    }

    if (url.pathname === '/api/telegram/status' && request.method === 'GET') {
      if (!(await verifyOwner(request, env))) return json({ error: 'Unauthorized' }, 401, cors);
      return json({
        ok: true,
        tokenConfigured: Boolean(env.TELEGRAM_BOT_TOKEN),
        webhookSecretConfigured: Boolean(env.TELEGRAM_WEBHOOK_SECRET),
        adminChatConfigured: Boolean(env.TELEGRAM_ADMIN_CHAT_ID),
        webhookUrl: url.origin + '/api/telegram/webhook',
      }, 200, cors);
    }

    if (url.pathname === '/api/telegram/events' && request.method === 'GET') {
      if (!(await verifyOwner(request, env))) return json({ error: 'Unauthorized' }, 401, cors);
      return json({ events: [], note: 'Riwayat peristiwa Worker belum diaktifkan; log eksekusi tersedia di Cloudflare Logs.' }, 200, cors);
    }

    if (url.pathname === '/api/telegram/notify' && request.method === 'POST') {
      if (!(await verifyOwner(request, env))) return json({ error: 'Unauthorized' }, 401, cors);
      if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_ADMIN_CHAT_ID) return json({ error: 'Secret TELEGRAM_BOT_TOKEN atau TELEGRAM_ADMIN_CHAT_ID belum diatur.' }, 503, cors);
      let payload;
      try { payload = await request.json(); } catch { return json({ error: 'JSON tidak valid.' }, 400, cors); }
      const message = String(payload?.message || '').trim();
      if (!message || message.length > 3000) return json({ error: 'Pesan wajib diisi dan maksimal 3000 karakter.' }, 400, cors);
      const response = await fetch('https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: env.TELEGRAM_ADMIN_CHAT_ID, text: message, disable_web_page_preview: true }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) return json({ error: result.description || 'Telegram API gagal.' }, 502, cors);
      return json({ ok: true, messageId: result.result?.message_id ?? null }, 200, cors);
    }

    return json({ error: 'Not found' }, 404, cors);
  },
};
