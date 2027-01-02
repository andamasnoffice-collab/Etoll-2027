// RekapToll UNS — Cloudflare Worker Bot Telegram (Cloud Firestore Edition)
// Dimigrasikan dari Realtime Database (rekaptoll-production) ke Cloud Firestore
// dengan pemisahan otomatis koleksi privat (Admin) dan koleksi publik tersamar (Mode Tamu).
//
// Variabel Lingkungan & Secrets yang wajib diatur di Cloudflare Worker:
// - TELEGRAM_BOT_TOKEN          (Secret)
// - TELEGRAM_WEBHOOK_SECRET     (Secret)
// - TELEGRAM_ALLOWED_USER_ID    (Variable: numeric Telegram user ID tunggal yang boleh memakai bot)
// - GEMINI_API_KEY              (Secret, boleh dipisah koma atau GEMINI_API_KEY_1..5)
// - FIREBASE_SERVICE_ACCOUNT_JSON (Secret, JSON Service Account milik project Firebase Anda)
// - FIREBASE_WEB_API_KEY        (Variable)
// - FIREBASE_PROJECT_ID         (Variable, default: intense-sign-hm2sj)
// - FIRESTORE_DATABASE_ID       (Variable, default: ai-studio-a8786249-98d6-4637-9e8e-8007a90b522a)
// - GDRIVE_WEBHOOK_URL          (Variable, opsional untuk upload foto struk ke Google Drive)
// - GDRIVE_ROOT_FOLDER_ID       (Variable, opsional ID folder induk Drive)
// - DEPOSIT_TARGET_ACCOUNT      (Variable, opsional, default: 671001021220533)
//
// Catatan: Daftarkan UID "rekaptoll-telegram-worker" melalui menu Bot Telegram di Web Admin
// agar aturan keamanan Firestore mengizinkan worker menulis transaksi & rekap bulanan.

const GEMINI_OCR_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
const MAX_GEMINI_KEYS = 4;
const MAX_GEMINI_ATTEMPTS_PER_REQUEST = 4;
const WORKER_UID = 'rekaptoll-telegram-worker';

const FETCH_TIMEOUTS = {
  telegramMeta: 7000,
  telegramFile: 10000,
  telegramApi: 8000,
  gemini: 15000,
  firebase: 10000,
  gdrive: 12000,
};

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'POST') {
      return new Response('OK - RekapToll UNS Bot Worker (Firestore)', { status: 200 });
    }

    const webhookSecret = String(env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    if (!webhookSecret) {
      return new Response('Webhook secret belum dikonfigurasi.', { status: 503 });
    }

    const headerSecret = String(request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '');
    if (!timingSafeEqual(headerSecret, webhookSecret)) {
      return new Response('Unauthorized', { status: 401 });
    }

    try {
      const declaredLength = Number(request.headers.get('Content-Length') || 0);
      const maxBodyBytes = 1024 * 1024;
      if (declaredLength > maxBodyBytes) {
        return new Response('Payload terlalu besar.', { status: 413 });
      }
      const rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).byteLength > maxBodyBytes) {
        return new Response('Payload terlalu besar.', { status: 413 });
      }
      const update = JSON.parse(rawBody);
      if (
        !update ||
        typeof update !== 'object' ||
        Array.isArray(update) ||
        !Number.isSafeInteger(update.update_id) ||
        update.update_id < 0
      ) {
        return new Response('Payload Telegram tidak valid: update_id wajib berupa integer non-negatif.', { status: 400 });
      }
      ctx.waitUntil(
        handleTelegramUpdateSafe(update, env).catch((err) => {
          console.error('Fatal unhandled worker error:', err);
        })
      );
    } catch (err) {
      console.error('Error parsing Telegram update:', err);
      return new Response('Payload JSON tidak valid.', { status: 400 });
    }

    return new Response('OK', { status: 200 });
  },
};

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i++) diff |= bufA[i] ^ bufB[i];
  return diff === 0;
}

function createTimeoutSignal(ms) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(new Error(`Timeout setelah ${ms}ms`)), ms);
  return {
    signal: controller.signal,
    isTimedOut: () => controller.signal.aborted,
    clear: () => clearTimeout(timerId),
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const t = createTimeoutSignal(timeoutMs);
  try {
    return await fetch(url, { ...options, signal: t.signal });
  } catch (err) {
    if (t.isTimedOut() || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
      const timeoutErr = new Error(`Waktu koneksi habis (${Math.round(timeoutMs / 1000)} detik).`);
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    throw err;
  } finally {
    t.clear();
  }
}

function getGeminiApiKeys(env) {
  const keys = [];
  if (env.GEMINI_API_KEY) {
    keys.push(
      ...String(env.GEMINI_API_KEY)
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean)
    );
  }
  for (let i = 1; i <= 5; i++) {
    const key = env[`GEMINI_API_KEY_${i}`];
    if (key && String(key).trim()) keys.push(String(key).trim());
  }
  return [...new Set(keys)];
}

function formatErrorReason(err) {
  const raw = String(err?.message || err || 'Kesalahan tidak diketahui').trim();
  const lower = raw.toLowerCase();

  if (err?.name === 'TimeoutError' || lower.includes('timeout') || lower.includes('aborted')) {
    return 'Waktu koneksi habis (Timeout). Server tujuan lambat merespons.';
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return 'Kuota API Gemini habis atau terkena limit (HTTP 429).';
  }
  if (lower.includes('502') || lower.includes('503') || lower.includes('504')) {
    return 'Server tujuan sedang sibuk atau gangguan sementara (HTTP 5xx).';
  }
  if (lower.includes('permission_denied') || lower.includes('http 401') || lower.includes('http 403')) {
    return 'Izin akses ditolak (periksa pendaftaran UID rekaptoll-telegram-worker dan Firestore Rules).';
  }
  if (lower.includes('already_exists') || lower.includes('409')) {
    return 'Dokumen duplikat sudah tercatat di Cloud Firestore.';
  }
  if (lower.includes('fetch failed') || lower.includes('network')) {
    return 'Gangguan koneksi jaringan ke server eksternal.';
  }
  return raw.slice(0, 220);
}

// ---------- Formatters (selaras dengan Web RekapToll UNS) ----------
function cleanStr(val, maxLen) {
  return String(val ?? '').trim().slice(0, maxLen);
}

function toSafeDocId(prefix, raw) {
  const slug = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, Math.max(8, 110 - prefix.length));
  return `${prefix}_${slug || Date.now()}`;
}

function formatCardNumber(raw) {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

function maskCardNumber(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 4) return '•••• ••••';
  return `•••• •••• •••• ${digits.slice(-4)}`;
}

function maskInvoiceNumber(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '—';
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

function maskNopol(raw) {
  const clean = String(raw || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!clean) return '—';
  const parts = clean.split(' ');
  if (parts.length >= 2) {
    return `${parts[0]} •••• ${parts[parts.length - 1]}`;
  }
  return `${clean.slice(0, 2)} ••••`;
}

function buildDriverSummaryKey(etollNumber, merchant = '') {
  const digits = String(etollNumber || '').replace(/\D/g, '');
  const seed = digits || String(merchant || 'driver').trim().toLowerCase().replace(/\s+/g, '_');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < seed.length; i += 1) {
    const code = seed.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hash =
    ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).slice(
      0,
      10
    );
  return digits.length >= 4 ? `drv_${hash}_${digits.slice(-4)}` : `drv_${hash}`;
}

function isValidHttpsOrEmpty(url) {
  const clean = String(url || '').trim();
  if (!clean) return '';
  if (clean.startsWith('https://') && clean.length <= 600) return clean;
  return '';
}

function detectBankFromCardNumber(cardNumber, fallbackText = '') {
  const digits = String(cardNumber || '').replace(/\D/g, '');
  const text = String(fallbackText || '').toLowerCase();
  if (
    digits.startsWith('6032') ||
    digits.startsWith('6087') ||
    digits.startsWith('6031') ||
    digits.startsWith('5899') ||
    digits.startsWith('6035') ||
    text.includes('mandiri') ||
    text.includes('e-money') ||
    text.includes('livin')
  ) {
    return { bank: 'Mandiri', label: 'Mandiri e-Money' };
  }
  if (
    digits.startsWith('6013') ||
    digits.startsWith('6019') ||
    digits.startsWith('6014') ||
    digits.startsWith('6015') ||
    text.includes('bca') ||
    text.includes('flazz')
  ) {
    return { bank: 'BCA', label: 'BCA Flazz' };
  }
  if (
    digits.startsWith('6018') ||
    digits.startsWith('5379') ||
    digits.startsWith('5221') ||
    text.includes('bri') ||
    text.includes('brizzi')
  ) {
    return { bank: 'BRI', label: 'BRI Brizzi' };
  }
  if (
    digits.startsWith('1515') ||
    digits.startsWith('7546') ||
    digits.startsWith('5401') ||
    text.includes('bni') ||
    text.includes('tapcash')
  ) {
    return { bank: 'BNI', label: 'BNI TapCash' };
  }
  if (digits.startsWith('6030') || text.includes('jakcard') || text.includes('dki')) {
    return { bank: 'Bank DKI', label: 'DKI JakCard' };
  }
  return { bank: 'BCA', label: 'BCA Flazz' };
}

function isCalendarDate(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function getJakartaCurrentDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

function getPreviousMonthKey(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getNextMonthKey(monthKey) {
  const [year, month] = monthKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Firebase Auth Custom Token & Firestore REST Client ----------
let firebaseTokenCache = { token: null, expiresAt: 0 };

function getFirebaseConfig(env) {
  const projectId = String(env.FIREBASE_PROJECT_ID || 'etoll-2027-production').trim();
  const databaseId = String(
    env.FIRESTORE_DATABASE_ID || '(default)'
  ).trim();
  if (!projectId || !databaseId) {
    throw new Error('FIREBASE_PROJECT_ID dan FIRESTORE_DATABASE_ID wajib diisi.');
  }
  return { projectId, databaseId };
}

function getDocResourceName(env, collectionName, docId) {
  const { projectId, databaseId } = getFirebaseConfig(env);
  return `projects/${projectId}/databases/${databaseId}/documents/${collectionName}/${docId}`;
}

function getFirestoreBaseUrl(env) {
  const { projectId, databaseId } = getFirebaseConfig(env);
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
}

function base64UrlEncode(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function pemToArrayBuffer(pem) {
  const body = String(pem || '').replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function getFirebaseIdToken(env) {
  const now = Math.floor(Date.now() / 1000);
  if (firebaseTokenCache.token && firebaseTokenCache.expiresAt > now + 120) {
    return firebaseTokenCache.token;
  }
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON || !env.FIREBASE_WEB_API_KEY) {
    throw new Error('Secret FIREBASE_SERVICE_ACCOUNT_JSON dan variable FIREBASE_WEB_API_KEY wajib diatur.');
  }
  const { projectId } = getFirebaseConfig(env);
  let sa;
  try {
    sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON bukan JSON valid.');
  }
  if (sa.project_id !== projectId || !sa.client_email || !sa.private_key) {
    throw new Error(`Service Account tidak cocok dengan project ${projectId} atau tidak lengkap.`);
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      sub: sa.client_email,
      aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat: now,
      exp: now + 3600,
      uid: WORKER_UID,
    })
  );
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const customToken = `${unsigned}.${base64UrlEncode(new Uint8Array(signature))}`;

  const exchange = await fetchWithTimeout(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    },
    FETCH_TIMEOUTS.firebase
  );
  const data = await exchange.json();
  if (!exchange.ok || !data.idToken) {
    throw new Error(`Pertukaran token Firebase gagal (HTTP ${exchange.status}): ${data.error?.message || 'respons tidak valid'}`);
  }
  firebaseTokenCache = {
    token: data.idToken,
    expiresAt: now + Math.max(0, Number(data.expiresIn || 3600) - 120),
  };
  return data.idToken;
}

// ---------- Firestore Value Codec ----------
function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return fields;
}

function fromFirestoreValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) {
    return (v.arrayValue.values || []).map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in v) {
    const obj = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) {
      obj[k] = fromFirestoreValue(val);
    }
    return obj;
  }
  return null;
}

function parseFirestoreDoc(docJson) {
  if (!docJson || !docJson.fields) return null;
  const parts = String(docJson.name || '').split('/');
  const id = parts[parts.length - 1] || '';
  const data = {};
  for (const [k, v] of Object.entries(docJson.fields)) {
    data[k] = fromFirestoreValue(v);
  }
  return { id, ...data };
}

async function firestoreRequest(env, url, options = {}) {
  const token = await getFirebaseIdToken(env);
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };
  return fetchWithTimeout(url, { ...options, headers }, FETCH_TIMEOUTS.firebase);
}

async function fsGetDocWithMetadata(env, collectionName, docId) {
  const url = `${getFirestoreBaseUrl(env)}/${collectionName}/${encodeURIComponent(docId)}`;
  const res = await firestoreRequest(env, url, { method: 'GET' });
  if (res.status === 404) return null;
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Firestore GET ${collectionName}/${docId} HTTP ${res.status}: ${txt.slice(0, 180)}`);
  }
  const document = await res.json();
  return { data: parseFirestoreDoc(document), updateTime: document.updateTime || '' };
}

async function fsGetDoc(env, collectionName, docId) {
  const result = await fsGetDocWithMetadata(env, collectionName, docId);
  return result?.data || null;
}

async function fsDeleteDoc(env, collectionName, docId) {
  const url = `${getFirestoreBaseUrl(env)}/${collectionName}/${encodeURIComponent(docId)}`;
  const res = await firestoreRequest(env, url, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Firestore DELETE ${collectionName}/${docId} HTTP ${res.status}`);
  }
}

async function fsCommit(env, writes) {
  const url = `${getFirestoreBaseUrl(env)}:commit`;
  const res = await firestoreRequest(env, url, {
    method: 'POST',
    body: JSON.stringify({ writes }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Firestore COMMIT HTTP ${res.status}: ${txt.slice(0, 260)}`);
  }
  return res.json();
}

async function fsQueryByMonth(env, collectionName, monthKey, maxLimit = 5000) {
  const url = `${getFirestoreBaseUrl(env)}:runQuery`;
  const pageSize = 250;
  const safeMax = Math.min(Math.max(Number(maxLimit) || 5000, 1), 5000);
  const documents = [];
  let lastDocumentName = '';

  while (documents.length < safeMax) {
    const remaining = safeMax - documents.length;
    const structuredQuery = {
      from: [{ collectionId: collectionName }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'monthKey' },
          op: 'EQUAL',
          value: { stringValue: monthKey },
        },
      },
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: Math.min(pageSize, remaining),
      ...(lastDocumentName
        ? { startAt: { values: [{ referenceValue: lastDocumentName }], before: false } }
        : {}),
    };
    const res = await firestoreRequest(env, url, {
      method: 'POST',
      body: JSON.stringify({ structuredQuery }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Firestore QUERY ${collectionName} HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }

    const rows = await res.json();
    const pageDocuments = rows.filter((row) => row.document).map((row) => row.document);
    if (pageDocuments.length === 0) break;

    // before:false makes the cursor exclusive (startAfter), so no row is repeated.
    documents.push(...pageDocuments);
    lastDocumentName = pageDocuments[pageDocuments.length - 1].name;

    if (pageDocuments.length < Math.min(pageSize, remaining)) break;
    if (documents.length >= safeMax) {
      const probeQuery = {
        from: [{ collectionId: collectionName }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'monthKey' },
            op: 'EQUAL',
            value: { stringValue: monthKey },
          },
        },
        orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        limit: 1,
        startAt: { values: [{ referenceValue: lastDocumentName }], before: false },
      };
      const probeRes = await firestoreRequest(env, url, {
        method: 'POST',
        body: JSON.stringify({ structuredQuery: probeQuery }),
      });
      if (!probeRes.ok) {
        const txt = await probeRes.text();
        throw new Error(`Firestore QUERY probe ${collectionName} HTTP ${probeRes.status}: ${txt.slice(0, 180)}`);
      }
      const probeRows = await probeRes.json();
      if (probeRows.some((row) => row.document)) {
        throw new Error(`Koleksi ${collectionName} bulan ${monthKey} melebihi batas aman ${safeMax}; rekap dibatalkan agar tidak memakai data parsial.`);
      }
      break;
    }
  }

  return documents.slice(0, safeMax).map((document) => parseFirestoreDoc(document)).filter(Boolean);
}

async function fsListCollection(env, collectionName, maxLimit = 5000) {
  const pageSize = 500;
  const safeMax = Math.min(Math.max(Number(maxLimit) || 5000, 1), 5000);
  const documents = [];
  let pageToken = '';

  while (documents.length < safeMax) {
    const params = new URLSearchParams({ pageSize: String(Math.min(pageSize, safeMax - documents.length)) });
    if (pageToken) params.set('pageToken', pageToken);
    const url = `${getFirestoreBaseUrl(env)}/${collectionName}?${params.toString()}`;
    const res = await firestoreRequest(env, url, { method: 'GET' });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Firestore LIST ${collectionName} HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
    const json = await res.json();
    const pageDocuments = (json.documents || []).filter(Boolean);
    documents.push(...pageDocuments);
    pageToken = String(json.nextPageToken || '');
    if (!pageToken || pageDocuments.length === 0) break;
    if (documents.length >= safeMax) {
      throw new Error(`Koleksi ${collectionName} melebihi batas aman ${safeMax}; proses dibatalkan agar tidak memakai data parsial.`);
    }
  }

  return documents.slice(0, safeMax).map((document) => parseFirestoreDoc(document)).filter(Boolean);
}

// ---------- Bot Sessions (Firestore /botSessions/{chatId}) ----------
async function getPendingSession(env, chatId) {
  return fsGetDoc(env, 'botSessions', String(chatId));
}

async function acquirePendingSessionSaveLock(env, chatId) {
  const id = String(chatId);
  const current = await fsGetDocWithMetadata(env, 'botSessions', id);
  if (!current?.data) return { acquired: false, session: null };
  if (!current.updateTime) throw new Error('Firestore tidak mengembalikan updateTime untuk sesi bot; penguncian dibatalkan.');
  if (current.data.isSaving === true) return { acquired: false, session: current.data };

  const session = current.data;
  const fields = toFirestoreFields({
    chatId: id,
    awaitingKasbon: Boolean(session.awaitingKasbon),
    awaitingAction: cleanStr(session.awaitingAction || '', 32),
    isSaving: true,
    etollNumber: cleanStr(session.etollNumber || '', 24),
    merchant: cleanStr(session.merchant || '', 150),
    amount: Math.max(0, Number(session.amount) || 0),
    invoiceNumber: cleanStr(session.invoiceNumber || '', 120),
    date: cleanStr(session.date || '', 10),
    fileId: cleanStr(session.fileId || '', 256),
    messageId: Number(session.messageId) || 0,
  });
  try {
    await fsCommit(env, [{
      update: {
        name: getDocResourceName(env, 'botSessions', id),
        fields,
      },
      currentDocument: { updateTime: current.updateTime },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    }]);
    return { acquired: true, session: { ...session, isSaving: true } };
  } catch (err) {
    const message = String(err?.message || err);
    if (/HTTP 409|HTTP 400|FAILED_PRECONDITION|ABORTED/i.test(message)) {
      return { acquired: false, session: null };
    }
    throw err;
  }
}

async function releasePendingSessionSaveLock(env, chatId) {
  const id = String(chatId);
  const current = await fsGetDocWithMetadata(env, 'botSessions', id);
  if (!current?.data || current.data.isSaving !== true || !current.updateTime) return false;
  const session = current.data;
  const fields = toFirestoreFields({
    chatId: id,
    awaitingKasbon: Boolean(session.awaitingKasbon),
    awaitingAction: cleanStr(session.awaitingAction || '', 32),
    isSaving: false,
    etollNumber: cleanStr(session.etollNumber || '', 24),
    merchant: cleanStr(session.merchant || '', 150),
    amount: Math.max(0, Number(session.amount) || 0),
    invoiceNumber: cleanStr(session.invoiceNumber || '', 120),
    date: cleanStr(session.date || '', 10),
    fileId: cleanStr(session.fileId || '', 256),
    messageId: Number(session.messageId) || 0,
  });
  try {
    await fsCommit(env, [{
      update: {
        name: getDocResourceName(env, 'botSessions', id),
        fields,
      },
      currentDocument: { updateTime: current.updateTime },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    }]);
    return true;
  } catch (err) {
    if (/HTTP 409|HTTP 400|FAILED_PRECONDITION|ABORTED/i.test(String(err?.message || err))) return false;
    throw err;
  }
}

async function savePendingSession(env, chatId, partial) {
  const id = String(chatId);
  const docData = {
    chatId: id,
    awaitingKasbon: Boolean(partial.awaitingKasbon),
    awaitingAction: cleanStr(partial.awaitingAction || '', 32),
    isSaving: Boolean(partial.isSaving),
    etollNumber: cleanStr(partial.etollNumber || '', 24),
    merchant: cleanStr(partial.merchant || '', 150),
    amount: Math.max(0, Number(partial.amount) || 0),
    invoiceNumber: cleanStr(partial.invoiceNumber || '', 120),
    date: cleanStr(partial.date || '', 10),
    fileId: cleanStr(partial.fileId || '', 256),
    messageId: Number(partial.messageId) || 0,
  };
  await fsCommit(env, [
    {
      update: {
        name: getDocResourceName(env, 'botSessions', id),
        fields: toFirestoreFields(docData),
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    },
  ]);
  return docData;
}

async function deletePendingSession(env, chatId) {
  await fsDeleteDoc(env, 'botSessions', String(chatId)).catch(() => {});
}

// ---------- Telegram Helpers ----------
async function notifyStageFailure(botToken, chatId, statusMsgId, stageName, err, extraHint = '') {
  const reason = formatErrorReason(err);
  const text =
    `❌ *PROSES TERHENTI / GAGAL*\n\n` +
    `📍 *Bagian yang gagal:* ${stageName}\n` +
    `🔍 *Penyebab:* ${reason}` +
    (extraHint ? `\n\n💡 *Saran:* ${extraHint}` : '');
  if (statusMsgId) await editTelegramMessage(botToken, chatId, statusMsgId, text);
  else await sendTelegramMessage(botToken, chatId, text);
}

async function editKasbonStatusMessage(botToken, chatId, messageId, text, replyMarkup = null) {
  const edited = await editTelegramMessage(botToken, chatId, messageId, text, replyMarkup);
  if (edited?.ok) return edited;
  if (String(edited?.description || '').toLowerCase().includes('message is not modified')) return edited;
  return sendTelegramMessage(botToken, chatId, text, replyMarkup);
}

async function handleTelegramUpdateSafe(update, env) {
  const botToken = env.TELEGRAM_BOT_TOKEN;
  // Fail closed: hanya satu akun Telegram yang diizinkan menjalankan bot.
  // Gunakan from.id (identitas akun), bukan chat.id (lokasi chat/grup).
  const allowedUserId = String(env.TELEGRAM_ALLOWED_USER_ID || '').trim();
  const senderId =
    update.callback_query?.from?.id ??
    update.message?.from?.id ??
    update.edited_message?.from?.id;
  if (!allowedUserId || !/^\d+$/.test(allowedUserId)) {
    console.error('TELEGRAM_ALLOWED_USER_ID belum dikonfigurasi dengan ID numerik.');
    return;
  }
  if (senderId === undefined || senderId === null || String(senderId) !== allowedUserId) {
    console.warn('Telegram update ditolak: akun tidak ada dalam daftar pengunggah.');
    return;
  }

  const chatId =
    update.callback_query?.message?.chat?.id ||
    update.message?.chat?.id ||
    update.edited_message?.chat?.id;
  if (!chatId || !botToken) return;

  try {
    await handleTelegramUpdate(update, env, botToken, chatId);
  } catch (err) {
    console.error('Unhandled error inside handleTelegramUpdate:', err);
    await notifyStageFailure(
      botToken,
      chatId,
      null,
      'Sistem Utama / Koneksi Cloud Firestore',
      err,
      'Silakan ulangi perintah atau kirim ulang foto beberapa saat lagi.'
    );
  }
}

async function handleTelegramUpdate(update, env, botToken, chatId) {
  const geminiApiKeys = getGeminiApiKeys(env);

  if (update.callback_query) {
    await handleCallbackQuery(update.callback_query, env, botToken);
    return;
  }

  const msg = update.message || update.edited_message;
  if (!msg) return;

  if (geminiApiKeys.length === 0) {
    await sendTelegramMessage(
      botToken,
      chatId,
      '⚠️ *Konfigurasi Belum Lengkap:* `GEMINI_API_KEY` belum diisi pada Cloudflare Variables.'
    );
    return;
  }

  const textMsg = String(msg.text || '').trim();

  if (textMsg === '/start' || textMsg === '/help' || textMsg.startsWith('/start ') || textMsg.startsWith('/help ')) {
    const welcomeText =
      `👋 *Selamat datang di Bot RekapToll UNS!*\n\n` +
      `Kirim foto struk e-Toll langsung ke chat. Untuk Deposit Kasbon, ketik /kasbon terlebih dahulu lalu kirim bukti transfer.\n\n` +
      `AI Gemini Vision akan membaca:\n` +
      `• 💰 Deposit Kasbon melalui /kasbon\n` +
      `• 💳 Nomor Kartu e-Toll (16 digit)\n` +
      `• 🏪 Merchant, Nominal, Invoice & Tanggal\n\n` +
      `✅ Tersinkron ke Cloud Firestore (data penuh Admin & data tersamar Mode Tamu)\n` +
      `📁 Auto-upload foto struk ke Google Drive per folder bulan (YYYY-MM)`;
    await sendTelegramMessage(botToken, chatId, welcomeText);
    return;
  }

  if (textMsg === '/kasbon' || textMsg.startsWith('/kasbon ')) {
    await savePendingSession(env, chatId, { awaitingKasbon: true });
    const targetAcc = String(env.DEPOSIT_TARGET_ACCOUNT || '671001021220533').replace(/\D/g, '');
    await sendTelegramMessage(
      botToken,
      chatId,
      `💰 *MODE DEPOSIT KASBON AKTIF*\n\nKirim bukti transfer sebagai *File/Dokumen* (bukan Photo) agar kualitas asli tetap terjaga saat dicetak.\n\nKetik /batal untuk keluar dari mode Kasbon.`
    );
    return;
  }

  if (textMsg === '/batal' || textMsg === '/cancel') {
    await deletePendingSession(env, chatId);
    await sendTelegramMessage(botToken, chatId, '🚫 *Sesi konfirmasi/pengeditan telah dibatalkan.*');
    return;
  }

  const fileId = getPhotoFileId(msg);
  if (fileId) {
    const activeSession = await getPendingSession(env, chatId);
    if (activeSession?.isSaving === true) {
      await sendTelegramMessage(botToken, chatId, '⏳ Transaksi sebelumnya masih disimpan. Tunggu hingga selesai sebelum mengirim bukti baru.');
      return;
    }
    if (activeSession?.awaitingKasbon === true) {
      await handleKasbonPhotoMessage(msg, fileId, env, botToken, geminiApiKeys);
    } else {
      await handlePhotoMessage(msg, fileId, env, botToken, geminiApiKeys);
    }
    return;
  }

  if (textMsg) {
    const session = await getPendingSession(env, chatId);
    if (session?.isSaving === true) {
      await sendTelegramMessage(botToken, chatId, '⏳ Transaksi sebelumnya masih disimpan. Tunggu hingga selesai.');
      return;
    }
    if (session && session.awaitingAction) {
      await handlePendingEditInput(msg, session, env, botToken);
      return;
    }
    await sendTelegramMessage(botToken, chatId, '📷 Kirim struk/invoice sebagai *File atau Dokumen* (bukan Photo) agar kualitas asli dipertahankan untuk cetak SPJ.');
  }
}

function getPhotoFileId(msg) {
  if (msg.photo && msg.photo.length > 0) {
    const sorted = [...msg.photo].sort((a, b) => (a.file_size || 0) - (b.file_size || 0));
    const optimal = sorted.find((p) => (p.width || 0) >= 800 || (p.height || 0) >= 800) || sorted[sorted.length - 1];
    return optimal.file_id;
  }
  if (msg.document && msg.document.mime_type && msg.document.mime_type.startsWith('image/')) {
    return msg.document.file_id;
  }
  return null;
}

// ---------- Kasbon Deposit Flow ----------
async function handleKasbonPhotoMessage(msg, fileId, env, botToken, geminiApiKeys) {
  const chatId = msg.chat.id;
  let statusMsgId = null;
  let currentStage = 'Inisialisasi Pesan Status Telegram';

  try {
    const status = await sendTelegramMessage(botToken, chatId, '⌛ *Bukti transfer diterima.* Mengunduh foto dari Telegram...');
    if (status?.ok && status.result?.message_id) statusMsgId = status.result.message_id;

    currentStage = 'Mengunduh Foto Bukti Transfer dari Telegram';
    const base64Image = await downloadTelegramFileAsBase64(botToken, fileId);

    currentStage = 'Membaca Bukti Transfer dengan AI Gemini Vision';
    await editKasbonStatusMessage(botToken, chatId, statusMsgId, '🔍 *Foto berhasil diunduh.* Memeriksa detail transfer dan rekening tujuan...');
    const bankData = await processBankTransferOcrWithGemini(geminiApiKeys, base64Image);

    if (!bankData) {
      await editKasbonStatusMessage(botToken, chatId, statusMsgId, '❌ Gemini tidak mengembalikan hasil pembacaan gambar.');
      return;
    }

    if (bankData.isBankTransfer !== true) {
      await editKasbonStatusMessage(
        botToken,
        chatId,
        statusMsgId,
        '⛔ *Bukti transfer tidak dikenali.* Deposit belum dicatat. Pastikan foto merupakan bukti transfer bank, bukan struk top-up e-Toll.'
      );
      await deletePendingSession(env, chatId);
      return;
    }

    const targetAccount = String(env.DEPOSIT_TARGET_ACCOUNT || '671001021220533').replace(/\D/g, '');
    const detectedAccount = String(bankData.recipientAccount || '').replace(/\D/g, '');
    const bankText = String(bankData.recipientBank || '').toUpperCase().replace(/[^A-Z]/g, '');
    const isBRI = bankText === 'BRI' || bankText.includes('BANKRAKYATINDONESIA') || bankText.includes('BANKRAKYAT');

    if (!isBRI || detectedAccount !== targetAccount) {
      await editKasbonStatusMessage(
        botToken,
        chatId,
        statusMsgId,
        `⛔ *Rekening tujuan tidak sesuai.* Deposit tidak dicatat.\n\nBank terbaca: ${bankData.recipientBank || '-'}\nRekening terbaca: ${detectedAccount || '-'}\nRekening tujuan wajib BRI: ${targetAccount}`
      );
      await deletePendingSession(env, chatId);
      return;
    }

    const amount = Number(bankData.amount) || 0;
    const date = String(bankData.date || '');
    const ref = String(bankData.referenceId || '').trim();
    if (bankData.success !== true || !Number.isSafeInteger(amount) || amount <= 0 || !isCalendarDate(date) || !ref || ref.length > 160) {
      await editKasbonStatusMessage(
        botToken,
        chatId,
        statusMsgId,
        `⚠️ *Data transfer belum lengkap.*\n• Status Sukses: ${bankData.success ? 'Ya' : 'Tidak terbaca'}\n• Nominal: Rp ${amount.toLocaleString('id-ID')}\n• Tanggal: ${date || '-'}\n• Ref ID: ${ref || '-'}`
      );
      return;
    }

    currentStage = 'Menyimpan Deposit Kasbon ke Cloud Firestore';
    await saveDepositTransfer(bankData, base64Image, env, botToken, chatId, statusMsgId);
    await deletePendingSession(env, chatId);
  } catch (err) {
    console.error(`Kasbon error at [${currentStage}]:`, err);
    await notifyStageFailure(botToken, chatId, statusMsgId, currentStage, err);
  }
}

async function saveDepositTransfer(data, base64Image, env, botToken, chatId, messageId) {
  const date = String(data.date || '');
  const monthKey = date.slice(0, 7);
  const amount = Math.max(0, Number(data.amount) || 0);
  const ref = String(data.referenceId || '').trim();
  if (!ref || ref.length > 160 || !Number.isSafeInteger(amount) || amount <= 0 || !isCalendarDate(date)) {
    throw new Error('Data deposit tidak valid: tanggal, nominal bulat, atau referensi bank tidak valid.');
  }
  // Hash the complete bank reference to avoid collisions caused by sanitizing/truncating it.
  const safeRef = await sha256Hex(ref);
  const depositId = toSafeDocId('bank', safeRef);

  const existing = await fsGetDoc(env, 'depositHistory', depositId);
  if (existing) {
    await editKasbonStatusMessage(
      botToken,
      chatId,
      messageId,
      `⚠️ *TRANSFER DUPLIKAT TERDETEKSI!*\n\nNomor referensi ${ref} sudah pernah dicatat. Total deposit tidak ditambah lagi.`
    );
    return;
  }

  let driveUrl = '';
  let driveMessage = 'Bukti Drive belum tersedia.';
  if (env.GDRIVE_WEBHOOK_URL) {
    try {
      const uploaded = await uploadInvoiceToGDriveWebhook(env, {
        base64: base64Image,
        fileName: `KASBON_${date}_${safeRef}.jpg`,
        folderName: monthKey,
        mimeType: 'image/jpeg',
      });
      driveUrl = isValidHttpsOrEmpty(
        uploaded?.url || uploaded?.webViewLink || uploaded?.fileUrl || uploaded?.driveUrl || uploaded?.link || ''
      );
      if (!driveUrl) driveMessage = uploaded?.message || 'Apps Script tidak mengembalikan URL HTTPS valid.';
    } catch (err) {
      driveMessage = formatErrorReason(err);
    }
  } else {
    driveMessage = 'GDRIVE_WEBHOOK_URL belum diatur.';
  }

  const noteText = cleanStr(
    `Ref: ${ref} | ${data.recipientBank || 'BRI'} ${data.recipientAccount || ''}${data.senderName ? ` | Dari: ${data.senderName}` : ''}`,
    240
  );

  await fsCommit(env, [
    {
      update: {
        name: getDocResourceName(env, 'depositHistory', depositId),
        fields: toFirestoreFields({
          monthKey,
          date,
          amount,
          proofUrl: driveUrl,
          proofName: cleanStr(`KASBON_${date}_${safeRef}.jpg`, 160),
          isOpening: false,
          note: noteText,
        }),
      },
      currentDocument: { exists: false },
      updateTransforms: [
        { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
        { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
      ],
    },
  ]);

  let summary = null;
  let summaryError = '';
  try {
    summary = await recalculateMonthSummary(env, monthKey);
  } catch (err) {
    console.error('Deposit summary recalc failed:', err);
    summaryError = formatErrorReason(err);
  }

  let feedback =
    `✅ *DEPOSIT KASBON BERHASIL DICATAT!*\n\n` +
    `💰 Nominal: *Rp ${amount.toLocaleString('id-ID')}*\n` +
    `📅 Tanggal: ${date}\n` +
    `🏦 Rekening tujuan: ${data.recipientBank || 'BRI'} ${data.recipientAccount || ''}\n` +
    `🧾 No. Referensi: ${ref}\n\n` +
    (summary
      ? `📊 Total deposit ${monthKey}: *Rp ${summary.depositTotal.toLocaleString('id-ID')}*\n` +
        `💼 Saldo kasbon akhir: *Rp ${summary.closingBalance.toLocaleString('id-ID')}*\n`
      : `⚠️ Deposit sudah tersimpan, tetapi rekap saldo gagal diperbarui (${summaryError}).\nJangan kirim ulang transfer ini; admin perlu memperbarui rekap.\n`);

  feedback += driveUrl
    ? `📁 Bukti Drive: [Buka File di Google Drive](${driveUrl})\n`
    : `⚠️ Bukti Drive: ${driveMessage}\n`;

  await logBotEvent(env, 'kasbon_saved', `Deposit Rp ${amount.toLocaleString('id-ID')} (${monthKey})`, 'received').catch(() => {});
  await editKasbonStatusMessage(botToken, chatId, messageId, feedback);
}

// ---------- Receipt OCR & Confirmation Flow ----------
async function handlePhotoMessage(msg, fileId, env, botToken, geminiApiKeys) {
  const chatId = msg.chat.id;
  let statusMsgId = null;
  let currentStage = 'Inisialisasi Pesan Status Telegram';

  try {
    const statusRes = await sendTelegramMessage(botToken, chatId, '⌛ *Foto diterima!* Mengunduh foto dari Telegram...');
    if (statusRes?.ok && statusRes.result) statusMsgId = statusRes.result.message_id;

    currentStage = 'Mengunduh Foto Struk dari Telegram';
    const base64Image = await downloadTelegramFileAsBase64(botToken, fileId);

    currentStage = 'Memindai Struk dengan AI Gemini Vision';
    await editTelegramMessage(botToken, chatId, statusMsgId, '🔍 *Foto berhasil diunduh.* Memindai teks struk dengan AI Gemini Vision...');
    const ocrData = await processOcrWithGemini(geminiApiKeys, base64Image);

    if (ocrData?.isBankTransfer === true) {
      await editTelegramMessage(
        botToken,
        chatId,
        statusMsgId,
        'ℹ️ *Gambar terdeteksi sebagai Bukti Transfer Bank.*\n\nUntuk mencatat Deposit Kasbon, ketik /kasbon terlebih dahulu lalu kirim ulang foto.'
      );
      return;
    }

    if (!ocrData || !(Number(ocrData.amount) > 0)) {
      await editTelegramMessage(
        botToken,
        chatId,
        statusMsgId,
        '❌ Nominal top-up tidak terbaca jelas. Pastikan foto terang, fokus, dan tidak terpotong.'
      );
      return;
    }

    const rawEtoll = String(ocrData.etollNumber || '').replace(/\D/g, '');
    if (rawEtoll.length !== 16 || /^0+$/.test(rawEtoll)) {
      await editTelegramMessage(
        botToken,
        chatId,
        statusMsgId,
        `❌ Nomor kartu terbaca tidak lengkap (${rawEtoll.length} digit). Nomor kartu e-Toll wajib 16 digit.`
      );
      return;
    }

    const sessionData = {
      awaitingKasbon: false,
      awaitingAction: '',
      isSaving: false,
      etollNumber: rawEtoll,
      merchant: cleanStr(ocrData.merchant || 'Top Up e-Toll', 150),
      amount: Math.max(0, Number(ocrData.amount) || 0),
      invoiceNumber: cleanStr(ocrData.invoiceNumber || `INV-${Date.now()}`, 120),
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(ocrData.date || '').trim())
        ? String(ocrData.date).trim()
        : getJakartaCurrentDate(),
      fileId,
      messageId: statusMsgId || 0,
    };

    currentStage = 'Menyimpan Sesi Konfirmasi ke Cloud Firestore';
    await savePendingSession(env, chatId, sessionData);

    currentStage = 'Memeriksa Nomor Kartu di Master Data';
    const cardCheck = await findRegisteredCard(env, rawEtoll);
    if (!cardCheck.registered) {
      const formatted = formatCardNumber(rawEtoll);
      await editTelegramMessage(
        botToken,
        chatId,
        statusMsgId,
        `🆕 *KARTU e-TOLL BELUM TERDAFTAR*\n\n` +
          `Nomor kartu hasil scan: ${formatted}\n` +
          `4 digit akhir: *${rawEtoll.slice(-4)}*\n\n` +
          `Tambahkan nomor kartu ini ke Master Data Cloud Firestore?`,
        {
          inline_keyboard: [
            [
              { text: '✅ Tambahkan ke Database', callback_data: 'card_register' },
              { text: '❌ Tolak', callback_data: 'card_reject' },
            ],
            [{ text: '🚫 Batalkan Transaksi', callback_data: 'confirm_cancel' }],
          ],
        }
      );
      return;
    }

    const { text, replyMarkup } = renderConfirmationMessage(sessionData);
    await editTelegramMessage(botToken, chatId, statusMsgId, text, replyMarkup);
  } catch (err) {
    console.error(`Error processing receipt at [${currentStage}]:`, err);
    await notifyStageFailure(botToken, chatId, statusMsgId, currentStage, err);
  }
}

function renderConfirmationMessage(session) {
  const formattedEtoll = formatCardNumber(session.etollNumber);
  const amount = Number(session.amount) || 0;
  const text =
    `📋 *KONFIRMASI HASIL SCAN STRUK*\n\n` +
    `Periksa kembali data sebelum disimpan:\n\n` +
    `💳 *No. Kartu e-Toll:* ${formattedEtoll}\n` +
    `🏪 *Merchant:* ${session.merchant || 'Top Up e-Toll'}\n` +
    `💰 *Nominal Topup:* *Rp ${amount.toLocaleString('id-ID')}*\n` +
    `📅 *Tanggal Transaksi:* ${session.date}\n` +
    `🧾 *No. Invoice/Resi:* ${session.invoiceNumber}\n\n` +
    `*Apakah data di atas sudah benar?*`;

  const replyMarkup = {
    inline_keyboard: [
      [
        { text: '✅ Simpan Data', callback_data: 'confirm_save' },
        { text: '❌ Batal', callback_data: 'confirm_cancel' },
      ],
      [
        { text: '💳 Ubah No Kartu', callback_data: 'edit_card' },
        { text: '📅 Ubah Tanggal', callback_data: 'edit_date' },
      ],
      [
        { text: '💰 Ubah Nominal', callback_data: 'edit_amount' },
        { text: '🏪 Ubah Merchant', callback_data: 'edit_merchant' },
      ],
    ],
  };
  return { text, replyMarkup };
}

async function handleCallbackQuery(callbackQuery, env, botToken) {
  const chatId = callbackQuery.message?.chat?.id;
  const messageId = callbackQuery.message?.message_id;
  const data = callbackQuery.data;
  if (!chatId) return;

  await answerCallbackQuery(botToken, callbackQuery.id);

  const session = await getPendingSession(env, chatId);
  if (!session) {
    await sendTelegramMessage(
      botToken,
      chatId,
      '⚠️ *Sesi konfirmasi telah kadaluarsa atau sudah diproses.* Silakan kirim ulang foto struk Anda.'
    );
    return;
  }

  if (session.isSaving === true && data !== 'confirm_save') {
    await sendTelegramMessage(botToken, chatId, '⏳ *Transaksi sedang disimpan.* Perubahan sesi sementara dikunci.');
    return;
  }

  if (data === 'confirm_cancel') {
    await deletePendingSession(env, chatId);
    await editTelegramMessage(botToken, chatId, messageId, '❌ *Pencatatan transaksi dibatalkan.*');
    return;
  }

  if (data === 'confirm_save') {
    const lock = await acquirePendingSessionSaveLock(env, chatId);
    if (!lock.acquired) {
      await sendTelegramMessage(botToken, chatId, '⏳ *Transaksi sedang diproses atau sesi berubah.* Mohon tunggu, lalu periksa status transaksi sebelum mencoba lagi.');
      return;
    }
    try {
      await processFinalSave(lock.session, env, botToken, chatId, messageId);
    } finally {
      await releasePendingSessionSaveLock(env, chatId).catch((err) => {
        console.error('Gagal melepas lock sesi bot:', err);
      });
    }
    return;
  }

  if (data === 'card_register') {
    await registerPendingCardAndContinue(session, env, botToken, chatId, messageId);
    return;
  }

  if (data === 'card_reject') {
    await deletePendingSession(env, chatId);
    await editTelegramMessage(botToken, chatId, messageId, '🚫 *Kartu baru ditolak.* Transaksi tidak disimpan.');
    return;
  }

  const editMap = {
    edit_card: ['card', '💳 *Ketik nomor kartu baru (16 digit angka):*\nContoh: 6032980012345678'],
    edit_date: ['date', '📅 *Ketik tanggal transaksi baru (Format: YYYY-MM-DD):*\nContoh: 2026-12-20'],
    edit_amount: ['amount', '💰 *Ketik nominal baru (angka murni):*\nContoh: 100000'],
    edit_merchant: ['merchant', '🏪 *Ketik nama merchant baru:*\nContoh: Indomaret, Tokopedia, Livin Mandiri'],
  };
  if (editMap[data]) {
    session.awaitingAction = editMap[data][0];
    await savePendingSession(env, chatId, session);
    await sendTelegramMessage(botToken, chatId, editMap[data][1]);
  }
}

async function handlePendingEditInput(msg, session, env, botToken) {
  const chatId = msg.chat.id;
  const inputText = String(msg.text || '').trim();
  const action = session.awaitingAction;

  if (action === 'card') {
    const rawDigits = inputText.replace(/\D/g, '');
    if (rawDigits.length !== 16) {
      await sendTelegramMessage(botToken, chatId, `⚠️ Nomor kartu harus tepat 16 digit (terbaca ${rawDigits.length}).`);
      return;
    }
    session.etollNumber = rawDigits;
  } else if (action === 'date') {
    const match = inputText.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (!match) {
      await sendTelegramMessage(botToken, chatId, '⚠️ Format tanggal tidak valid. Gunakan YYYY-MM-DD.');
      return;
    }
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      await sendTelegramMessage(botToken, chatId, '⚠️ Tanggal tidak ada di kalender.');
      return;
    }
    session.date = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  } else if (action === 'amount') {
    const num = Number(inputText.replace(/[^0-9]/g, ''));
    if (!(num > 0)) {
      await sendTelegramMessage(botToken, chatId, '⚠️ Nominal harus angka lebih dari 0.');
      return;
    }
    session.amount = num;
  } else if (action === 'merchant') {
    if (!inputText) {
      await sendTelegramMessage(botToken, chatId, '⚠️ Nama merchant tidak boleh kosong.');
      return;
    }
    session.merchant = cleanStr(inputText, 150);
  }

  session.awaitingAction = '';
  await savePendingSession(env, chatId, session);
  const { text, replyMarkup } = renderConfirmationMessage(session);
  await sendTelegramMessage(botToken, chatId, text, replyMarkup);
}

// ---------- Master Cards Lookup & Register ----------
async function findRegisteredCard(env, cardNumber) {
  const cleanNumber = String(cardNumber || '').replace(/\D/g, '');
  const cards = await fsListCollection(env, 'cards', 5000);
  const match = cards.find((c) => String(c.number || '').replace(/\D/g, '') === cleanNumber);
  return { registered: Boolean(match), card: match || null, cards };
}

async function registerPendingCardAndContinue(session, env, botToken, chatId, messageId) {
  const cleanNumber = String(session.etollNumber || '').replace(/\D/g, '');
  if (cleanNumber.length !== 16) {
    await editTelegramMessage(botToken, chatId, messageId, '❌ Nomor kartu harus 16 digit.');
    await deletePendingSession(env, chatId);
    return;
  }

  try {
    const current = await findRegisteredCard(env, cleanNumber);
    if (!current.registered) {
      const cardId = toSafeDocId('card', `${cleanNumber.slice(-4)}_${Date.now()}`);
      const detected = detectBankFromCardNumber(cleanNumber, session.merchant);
      await fsCommit(env, [
        {
          update: {
            name: getDocResourceName(env, 'cards', cardId),
            fields: toFirestoreFields({
              number: formatCardNumber(cleanNumber),
              label: `Kartu baru ${cleanNumber.slice(-4)}`,
              nopol: '',
              bank: detected.bank,
              nfcUid: '',
            }),
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        },
      ]);
    }
    session.awaitingAction = '';
    await savePendingSession(env, chatId, session);
    const { text, replyMarkup } = renderConfirmationMessage(session);
    await editTelegramMessage(
      botToken,
      chatId,
      messageId,
      `✅ *Kartu ${cleanNumber.slice(-4)} berhasil didaftarkan di Master Data.*\n\n${text}`,
      replyMarkup
    );
  } catch (err) {
    await notifyStageFailure(botToken, chatId, messageId, 'Mendaftarkan Kartu Baru di Firestore', err);
  }
}

// ---------- Final Save (Dual Write + Monthly Summary Recalc) ----------
async function processFinalSave(session, env, botToken, chatId, messageId) {
  const rawEtoll = String(session.etollNumber || '').replace(/\D/g, '');
  if (rawEtoll.length !== 16) {
    await editTelegramMessage(botToken, chatId, messageId, '❌ Nomor kartu bukan 16 digit.');
    return;
  }

  const date = String(session.date || '').trim();
  if (!isCalendarDate(date)) {
    await editTelegramMessage(botToken, chatId, messageId, '❌ Format tanggal tidak valid (wajib YYYY-MM-DD).');
    return;
  }

  const monthKey = date.slice(0, 7);
  const merchant = cleanStr(session.merchant || 'Top Up e-Toll', 150);
  const amount = Math.max(0, Number(session.amount) || 0);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    await editTelegramMessage(botToken, chatId, messageId, '❌ Nominal transaksi harus berupa angka bulat lebih dari 0.');
    return;
  }
  const invoiceNumber = cleanStr(session.invoiceNumber || `INV-${Date.now()}`, 120);
  const invoiceClean = invoiceNumber.toLowerCase();

  const cardCheck = await findRegisteredCard(env, rawEtoll);
  if (!cardCheck.registered) {
    await editTelegramMessage(
      botToken,
      chatId,
      messageId,
      `🆕 *KARTU BELUM TERDAFTAR*\n\nTambahkan kartu ${formatCardNumber(rawEtoll)} ke Master Data terlebih dahulu?`,
      {
        inline_keyboard: [
          [
            { text: '✅ Tambahkan ke Database', callback_data: 'card_register' },
            { text: '❌ Tolak', callback_data: 'card_reject' },
          ],
        ],
      }
    );
    return;
  }

  const invoiceHash = await sha256Hex(invoiceClean);
  const indexId = toSafeDocId('inv', `${monthKey}_${invoiceHash}`);
  const existingIdx = await fsGetDoc(env, 'invoiceIndex', indexId);
  if (existingIdx) {
    await editTelegramMessage(
      botToken,
      chatId,
      messageId,
      `⚠️ *INVOICE DUPLIKAT TERDETEKSI!*\n\nNomor Invoice ${invoiceNumber} sudah pernah dicatat pada ${monthKey}.`
    );
    await deletePendingSession(env, chatId);
    return;
  }

  await editTelegramMessage(botToken, chatId, messageId, '⏳ *Mengunggah foto struk ke Google Drive & menyimpan ke Cloud Firestore...*');

  let driveUrl = '';
  let driveErrorMsg = '';
  if (session.fileId && env.GDRIVE_WEBHOOK_URL) {
    try {
      const base64File = await downloadTelegramFileAsBase64(botToken, session.fileId);
      const cleanInv = invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
      const uploadResult = await uploadInvoiceToGDriveWebhook(env, {
        base64: base64File,
        fileName: `${date}_${rawEtoll.slice(-4)}_${cleanInv}.jpg`,
        folderName: monthKey,
        mimeType: 'image/jpeg',
      });
      driveUrl = isValidHttpsOrEmpty(
        uploadResult?.url || uploadResult?.webViewLink || uploadResult?.fileUrl || ''
      );
      if (!driveUrl && uploadResult?.message) driveErrorMsg = uploadResult.message;
    } catch (err) {
      driveErrorMsg = formatErrorReason(err);
    }
  }

  const matchedCard = cardCheck.card;
  const bankInfo = detectBankFromCardNumber(rawEtoll, merchant);
  const bank = cleanStr(matchedCard?.bank || bankInfo.bank, 40);
  const formattedEtoll = formatCardNumber(rawEtoll);
  const maskedCard = maskCardNumber(rawEtoll);
  // Use the full invoice hash so different long invoice numbers cannot collide after truncation.
  const txId = toSafeDocId('tx', `${monthKey}_${invoiceHash}_${rawEtoll.slice(-4)}`);

  try {
    await fsCommit(env, [
      {
        update: {
          name: getDocResourceName(env, 'invoiceIndex', indexId),
          fields: toFirestoreFields({
            monthKey,
            invoiceHash,
            transactionId: txId,
          }),
        },
        currentDocument: { exists: false },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
      },
      {
        update: {
          name: getDocResourceName(env, 'transactions', txId),
          fields: toFirestoreFields({
            monthKey,
            date,
            etollNumber: formattedEtoll,
            maskedCard,
            merchant,
            amount,
            invoiceNumber,
            bank,
            source: 'Telegram Bot',
            gdriveUrl: driveUrl,
          }),
        },
        currentDocument: { exists: false },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
      },
      {
        update: {
          name: getDocResourceName(env, 'publicTransactions', txId),
          fields: toFirestoreFields({
            monthKey,
            date,
            driverLabel: cleanStr(matchedCard?.label || merchant || 'Pengemudi', 120),
            maskedCard,
            invoiceMasked: maskInvoiceNumber(invoiceNumber),
            bank,
            amount,
            source: 'Telegram Bot',
          }),
        },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
      },
    ]);
  } catch (err) {
    if (String(err?.message || '').toLowerCase().includes('already_exists') || String(err?.message || '').includes('409')) {
      await editTelegramMessage(
        botToken,
        chatId,
        messageId,
        `⚠️ *INVOICE DUPLIKAT TERDETEKSI!*\n\nNomor Invoice ${invoiceNumber} sudah tercatat di sistem.`
      );
      await deletePendingSession(env, chatId);
      return;
    }
    await notifyStageFailure(botToken, chatId, messageId, 'Menyimpan Transaksi ke Cloud Firestore', err);
    return;
  }

  let summary;
  let cardTotal = amount;
  let cardCount = 1;
  try {
    summary = await recalculateMonthSummary(env, monthKey, cardCheck.cards);
    const targetDriverKey = buildDriverSummaryKey(rawEtoll, merchant);
    const driverEntry = summary.driverSummaries.find((d) => d.key === targetDriverKey);
    if (driverEntry) {
      cardTotal = driverEntry.total;
      cardCount = driverEntry.count;
    }
  } catch (err) {
    console.error('Summary recalc failed:', { message: String(err?.message || err), stack: String(err?.stack || '').slice(0, 2400), monthKey, projectId: env.FIREBASE_PROJECT_ID || 'etoll-2027-production', databaseId: env.FIRESTORE_DATABASE_ID || '(default)' });
    summary = null;
  }

  let successText =
    `✅ *TRANSAKSI BERHASIL DICATAT!*\n\n` +
    `💳 *No. Kartu:* ${formattedEtoll}\n` +
    `🏪 *Merchant:* ${merchant}\n` +
    `💰 *Nominal:* *Rp ${amount.toLocaleString('id-ID')}*\n` +
    `🧾 *No. Invoice:* ${invoiceNumber}\n` +
    `📅 *Tanggal:* ${date}\n`;

  if (driveUrl) {
    successText += `📁 *Bukti Drive:* [Buka File di Google Drive](${driveUrl})\n`;
  } else if (env.GDRIVE_WEBHOOK_URL && driveErrorMsg) {
    successText += `⚠️ *Google Drive Gagal:* (${driveErrorMsg})\n`;
  }

  if (summary) {
    successText +=
      `\n━━━━━━━━━━━━━━━━━━━━\n` +
      `📊 *REKAP BULAN ${monthKey}:*\n` +
      `💳 *Kartu (${rawEtoll.slice(-4)}):* *Rp ${cardTotal.toLocaleString('id-ID')}* (${cardCount}x)\n` +
      `🌐 *Total Bulan Ini:* *Rp ${summary.spendingTotal.toLocaleString('id-ID')}* (${summary.transactionCount}x)\n` +
      `━━━━━━━━━━━━━━━━━━━━\n\n` +
      `Tersinkron ke Dashboard Admin & Mode Tamu (data tersamar)!`;
  } else {
    successText +=
      `\n⚠️ Transaksi sudah tersimpan di database, tetapi rekap bulanan gagal diperbarui.\n` +
      `Jangan kirim ulang struk ini. Admin perlu menjalankan pembaruan rekap.`;
  }

  await logBotEvent(env, 'tx_saved', `Transaksi Rp ${amount.toLocaleString('id-ID')} · ${bank} (${monthKey})`, 'received').catch(() => {});
  await deletePendingSession(env, chatId);
  await editTelegramMessage(botToken, chatId, messageId, successText);
}

// Rebuild saldo berantai untuk bulan target dan semua bulan rekap sesudahnya.
async function recalculateMonthSummary(env, monthKey, preloadedCards = null) {
  const requestedMonth = String(monthKey || '');
  if (!/^\d{4}-\d{2}$/.test(requestedMonth)) {
    throw new Error('Bulan rekap tidak valid.');
  }

  const currentMonth = getJakartaCurrentDate().slice(0, 7);
  if (requestedMonth > currentMonth) {
    throw new Error('Bulan rekap tidak boleh melewati bulan berjalan.');
  }

  // Read known month document IDs directly. The REST collection-list endpoint
  // does not reliably map pageSize to Rules request.query.limit, so avoid LIST
  // here and use document GETs permitted by monthlySummaries/{monthKey}.
  const monthKeys = [];
  let cursor = requestedMonth;
  while (cursor <= currentMonth && monthKeys.length < 36) {
    monthKeys.push(cursor);
    cursor = getNextMonthKey(cursor);
  }
  if (cursor <= currentMonth) {
    throw new Error('Rentang pembaruan rekap melebihi 36 bulan. Jalankan pembaruan per rentang yang lebih kecil.');
  }

  const [existingSummaries, cards] = await Promise.all([
    Promise.all(monthKeys.map((key) => fsGetDoc(env, 'monthlySummaries', key))),
    preloadedCards ? Promise.resolve(preloadedCards) : fsListCollection(env, 'cards', 5000),
  ]);
  const months = new Set([requestedMonth, currentMonth]);
  existingSummaries.forEach((summary) => {
    const key = String(summary?.monthKey || '');
    if (/^\d{4}-\d{2}$/.test(key) && key >= requestedMonth && key <= currentMonth) {
      months.add(key);
    }
  });

  const orderedMonths = [...months].filter((key) => key >= requestedMonth && key <= currentMonth).sort();
  let result = null;
  for (const key of orderedMonths) {
    result = await recalculateSingleMonthSummary(env, key, cards);
  }
  if (!result) throw new Error('Tidak ada bulan yang dapat dihitung ulang.');
  return result;
}

async function recalculateSingleMonthSummary(env, monthKey, preloadedCards = null) {
  const prevMonthKey = getPreviousMonthKey(monthKey);
  const [prevSummary, txs, deposits, cards] = await Promise.all([
    fsGetDoc(env, 'monthlySummaries', prevMonthKey),
    fsQueryByMonth(env, 'transactions', monthKey, 5000),
    fsQueryByMonth(env, 'depositHistory', monthKey, 5000),
    preloadedCards ? Promise.resolve(preloadedCards) : fsListCollection(env, 'cards', 5000),
  ]);

  const cardMap = new Map();
  cards.forEach((c) => {
    const digits = String(c.number || '').replace(/\D/g, '');
    if (digits) cardMap.set(digits, c);
  });

  const openingBalance = Number(prevSummary?.closingBalance || 0);
  const depositTotal = deposits.reduce((s, d) => s + (Number(d.amount) || 0), 0);
  const spendingTotal = txs.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const closingBalance = openingBalance + depositTotal - spendingTotal;

  const bankTotals = {};
  const dailyTotals = {};
  const driverMap = {};

  txs.forEach((tx) => {
    const digits = String(tx.etollNumber || '').replace(/\D/g, '');
    const card = cardMap.get(digits);
    const bankInfo = detectBankFromCardNumber(tx.etollNumber, tx.merchant);
    const bankKey = cleanStr(card?.bank || tx.bank || bankInfo.bank, 40) || 'Lainnya';

    if (!bankTotals[bankKey]) {
      bankTotals[bankKey] = { bank: bankKey, label: bankInfo.label, total: 0, count: 0 };
    }
    bankTotals[bankKey].total += Number(tx.amount) || 0;
    bankTotals[bankKey].count += 1;

    if (/^\d{4}-\d{2}-\d{2}$/.test(tx.date)) {
      if (!dailyTotals[tx.date]) dailyTotals[tx.date] = { total: 0, count: 0 };
      dailyTotals[tx.date].total += Number(tx.amount) || 0;
      dailyTotals[tx.date].count += 1;
    }

    const driverKey = buildDriverSummaryKey(tx.etollNumber, tx.merchant);
    if (!driverMap[driverKey]) {
      driverMap[driverKey] = {
        key: driverKey,
        label: cleanStr(card?.label || tx.merchant || 'Pengemudi', 120),
        nopolMasked: maskNopol(card?.nopol || ''),
        maskedCard: maskCardNumber(tx.etollNumber),
        bank: bankKey,
        total: 0,
        count: 0,
      };
    }
    driverMap[driverKey].total += Number(tx.amount) || 0;
    driverMap[driverKey].count += 1;
  });

  const driverSummaries = Object.values(driverMap)
    .sort((a, b) => b.total - a.total)
    .slice(0, 100);

  const summary = {
    monthKey,
    openingBalance,
    depositTotal,
    spendingTotal,
    closingBalance,
    transactionCount: txs.length,
    activeDriverCount: driverSummaries.length,
    bankTotals,
    dailyTotals,
    driverSummaries,
  };

  await fsCommit(env, [
    {
      update: {
        name: getDocResourceName(env, 'monthlySummaries', monthKey),
        fields: toFirestoreFields(summary),
      },
      // No existence precondition: Firestore upserts the summary document.
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    },
  ]);

  return summary;
}

async function logBotEvent(env, eventType, summary, status) {
  const eventId = toSafeDocId('tg', `${Date.now()}_${Math.floor(Math.random() * 999)}`);
  await fsCommit(env, [
    {
      update: {
        name: getDocResourceName(env, 'telegramEvents', eventId),
        fields: toFirestoreFields({
          eventType: cleanStr(eventType, 60),
          summary: cleanStr(summary, 300),
          status,
        }),
      },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    },
  ]);
}

// ---------- Google Drive Apps Script Uploader ----------
async function uploadInvoiceToGDriveWebhook(env, { base64, fileName, folderName, mimeType }) {
  const webhookUrl = String(env.GDRIVE_WEBHOOK_URL || "").trim();
  const webhookSecret = String(env.GDRIVE_WEBHOOK_SECRET || "").trim();

  if (!webhookUrl) throw new Error("GDRIVE_WEBHOOK_URL belum dikonfigurasi.");
  if (!webhookSecret) throw new Error("GDRIVE_WEBHOOK_SECRET belum dikonfigurasi.");
  if (!base64) throw new Error("Data foto struk kosong.");

  const rawFolderId = env.GDRIVE_ROOT_FOLDER_ID
    ? String(env.GDRIVE_ROOT_FOLDER_ID).split("?")[0].trim()
    : "";

  const response = await fetchWithTimeout(
    webhookUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        webhookSecret,
        base64Data: base64,
        base64,
        fileName,
        folderName,
        mimeType: mimeType || "image/jpeg",
        rootFolderId: rawFolderId
      }),
      redirect: "follow"
    },
    FETCH_TIMEOUTS.gdrive
  );

  const responseText = await response.text();
  let result;

  try {
    result = JSON.parse(responseText);
  } catch {
    throw new Error(
      `Respons Apps Script bukan JSON valid. HTTP ${response.status}: ${responseText.slice(0, 250)}`
    );
  }

  if (!response.ok) {
    throw new Error(
      `Webhook Drive HTTP ${response.status}: ${responseText.slice(0, 250)}`
    );
  }

  if (result?.success !== true || !result?.fileUrl) {
    throw new Error(
      result?.error ||
      result?.message ||
      "Apps Script tidak mengonfirmasi upload berhasil."
    );
  }

  return result;
}

function buildPayloadForModel(basePayload, model) {
  if (model === 'gemini-3.8-flash') {
    return {
      ...basePayload,
      generationConfig: {
        ...basePayload.generationConfig,
        thinkingConfig: { thinkingLevel: 'low' },
      },
    };
  }
  return basePayload;
}

async function callGeminiWithFallback(apiKeys, basePayload, stageLabel) {
  let lastErr = null;
  const usableKeys = apiKeys.slice(0, MAX_GEMINI_KEYS);
  let attempts = 0;

  for (let keyIdx = 0; keyIdx < usableKeys.length; keyIdx++) {
    const apiKey = usableKeys[keyIdx];
    for (const model of GEMINI_OCR_MODELS) {
      if (attempts >= MAX_GEMINI_ATTEMPTS_PER_REQUEST) break;
      attempts += 1;

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      try {
        const response = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildPayloadForModel(basePayload, model)),
          },
          FETCH_TIMEOUTS.gemini
        );
        if (response.ok) {
          const result = await response.json();
          const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) return JSON.parse(text);
          lastErr = new Error(`${stageLabel} (${model}) mengembalikan respons kosong.`);
          continue;
        }
        const errTxt = await response.text();
        const isQuota =
          response.status === 429 ||
          errTxt.toLowerCase().includes('resource_exhausted') ||
          errTxt.toLowerCase().includes('quota');
        lastErr = new Error(`Gemini Key #${keyIdx + 1} (${model}) [HTTP ${response.status}]: ${errTxt.slice(0, 160)}`);
        if (isQuota || !(response.status >= 500 || response.status === 408)) break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (attempts >= MAX_GEMINI_ATTEMPTS_PER_REQUEST) break;
  }
  throw lastErr || new Error(`${stageLabel} gagal pada semua API Key Gemini.`);
}

async function processBankTransferOcrWithGemini(apiKeys, base64Image) {
  const promptText = `BERTINDAK SEBAGAI OCR BUKTI TRANSFER BANK INDONESIA. Baca gambar dengan teliti dan keluarkan JSON sesuai skema.
- isBankTransfer = true jika bukti transfer antar rekening bank (termasuk BRI/BRImo/BI-FAST).
- isBankTransfer = false HANYA jika jelas struk pembelian/top-up e-Toll/BRIZZI/Flazz/e-money.
- recipientAccount: angka saja pada bagian Penerima (bukan pengirim).
- amount: nominal transfer utama (bukan total termasuk biaya admin).
- date: format YYYY-MM-DD.
- referenceId: Ref ID lengkap (jangan gunakan BIZ ID jika Ref ID ada).
Jangan mengarang digit yang tidak terlihat.`;

  const payload = {
    contents: [
      {
        role: 'user',
        parts: [{ text: promptText }, { inlineData: { mimeType: 'image/jpeg', data: base64Image } }],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          isBankTransfer: { type: 'BOOLEAN' },
          success: { type: 'BOOLEAN' },
          recipientBank: { type: 'STRING' },
          recipientAccount: { type: 'STRING' },
          recipientName: { type: 'STRING' },
          amount: { type: 'NUMBER' },
          date: { type: 'STRING' },
          referenceId: { type: 'STRING' },
          senderName: { type: 'STRING' },
        },
        required: ['isBankTransfer', 'success', 'recipientBank', 'recipientAccount', 'amount', 'date', 'referenceId'],
      },
    },
  };

  const parsed = await callGeminiWithFallback(apiKeys, payload, 'OCR bukti transfer');
  if (!parsed) return null;
  parsed.recipientAccount = String(parsed.recipientAccount || '').replace(/\D/g, '');
  parsed.referenceId = String(parsed.referenceId || '').trim();
  return parsed;
}

async function processOcrWithGemini(apiKeys, base64Image) {
  const promptText = `Anda adalah sistem OCR khusus struk e-Toll Indonesia (e-Money, BCA Flazz, BRIZZI, TapCash, Livin, Tokopedia, Indomaret).
Jika gambar adalah bukti transfer antar rekening bank dan BUKAN top-up e-Toll, set isBankTransfer = true.
Ekstrak JSON:
1. isBankTransfer (boolean)
2. etollNumber (16 digit angka saja)
3. merchant
4. amount (angka murni)
5. invoiceNumber
6. date (YYYY-MM-DD)`;

  const payload = {
    contents: [
      {
        role: 'user',
        parts: [{ text: promptText }, { inlineData: { mimeType: 'image/jpeg', data: base64Image } }],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          isBankTransfer: { type: 'BOOLEAN' },
          etollNumber: { type: 'STRING' },
          merchant: { type: 'STRING' },
          amount: { type: 'NUMBER' },
          invoiceNumber: { type: 'STRING' },
          date: { type: 'STRING' },
        },
        required: ['isBankTransfer', 'etollNumber', 'merchant', 'amount', 'invoiceNumber', 'date'],
      },
    },
  };

  return callGeminiWithFallback(apiKeys, payload, 'OCR struk e-Toll');
}

// ---------- Telegram Bot API ----------
async function downloadTelegramFileAsBase64(botToken, fileId) {
  const metaRes = await fetchWithTimeout(
    `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
    {},
    FETCH_TIMEOUTS.telegramMeta
  );
  if (!metaRes.ok) throw new Error(`Telegram getFile HTTP ${metaRes.status}.`);
  const meta = await metaRes.json();
  if (!meta.ok || !meta.result?.file_path) throw new Error('Telegram tidak memberikan lokasi file foto.');

  const fileRes = await fetchWithTimeout(
    `https://api.telegram.org/file/bot${botToken}/${meta.result.file_path}`,
    {},
    FETCH_TIMEOUTS.telegramFile
  );
  if (!fileRes.ok) throw new Error(`Unduh foto Telegram HTTP ${fileRes.status}.`);
  const bytes = new Uint8Array(await fileRes.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

async function postTelegramWithFallback(url, baseBody) {
  let response = await fetchWithTimeout(
    url,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(baseBody) },
    FETCH_TIMEOUTS.telegramApi
  );
  let result = await response.json();
  if (!result.ok && /parse entities|can't parse|can't find end/i.test(String(result.description || ''))) {
    const fallback = { ...baseBody, text: String(baseBody.text || '').replace(/[*_`[\]()]/g, '') };
    delete fallback.parse_mode;
    response = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fallback) },
      FETCH_TIMEOUTS.telegramApi
    );
    result = await response.json();
  }
  return result;
}

async function sendTelegramMessage(botToken, chatId, text, replyMarkup = null) {
  const body = { chat_id: chatId, text: String(text || ''), parse_mode: 'Markdown' };
  if (replyMarkup) body.reply_markup = replyMarkup;
  try {
    return await postTelegramWithFallback(`https://api.telegram.org/bot${botToken}/sendMessage`, body);
  } catch (err) {
    return { ok: false, description: err?.message || String(err) };
  }
}

async function editTelegramMessage(botToken, chatId, messageId, text, replyMarkup = null) {
  if (!messageId) return sendTelegramMessage(botToken, chatId, text, replyMarkup);
  const body = { chat_id: chatId, message_id: messageId, text: String(text || ''), parse_mode: 'Markdown' };
  if (replyMarkup) body.reply_markup = replyMarkup;
  try {
    return await postTelegramWithFallback(`https://api.telegram.org/bot${botToken}/editMessageText`, body);
  } catch (err) {
    return { ok: false, description: err?.message || String(err) };
  }
}

async function answerCallbackQuery(botToken, callbackQueryId) {
  try {
    await fetchWithTimeout(
      `https://api.telegram.org/bot${botToken}/answerCallbackQuery`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: callbackQueryId }),
      },
      FETCH_TIMEOUTS.telegramMeta
    );
  } catch {
    // Ignore transient callback ack errors
  }
}
