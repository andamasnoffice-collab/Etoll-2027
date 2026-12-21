const GEMINI_OCR_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
const MAX_GEMINI_KEYS = 4;
const MAX_GEMINI_ATTEMPTS_PER_REQUEST = 4;

const FETCH_TIMEOUTS = {
  telegramMeta: 7000,
  telegramFile: 10000,
  telegramApi: 8000,
  gemini: 15000,
  firebase: 8000,
  gdrive: 10000
};

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'POST') {
      return new Response('OK - RekapToll Bot Worker Active', { status: 200 });
    }

    const webhookSecret = String(env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    if (!webhookSecret) {
      return new Response('Webhook secret belum dikonfigurasi.', { status: 503 });
    }
    if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== webhookSecret) {
      return new Response('Unauthorized', { status: 401 });
    }

    try {
      const update = await request.json();
      if (update) {
        ctx.waitUntil(
          handleTelegramUpdateSafe(update, env).catch((err) => {
            console.error('Fatal unhandled worker error:', err);
          })
        );
      }
    } catch (err) {
      console.error('Error parsing Telegram update:', err);
    }

    return new Response('OK', { status: 200 });
  }
};

function createTimeoutSignal(ms) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(new Error(`Timeout setelah ${ms}ms`)), ms);
  return {
    signal: controller.signal,
    isTimedOut: () => controller.signal.aborted,
    clear: () => clearTimeout(timerId)
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const t = createTimeoutSignal(timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: t.signal
    });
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
    const splitKeys = String(env.GEMINI_API_KEY)
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    keys.push(...splitKeys);
  }

  for (let i = 1; i <= 5; i++) {
    const key = env[`GEMINI_API_KEY_${i}`];
    if (key && String(key).trim()) {
      keys.push(String(key).trim());
    }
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
    return 'Izin akses ditolak (Autentikasi/Rules Firebase bermasalah).';
  }
  if (lower.includes('412') || lower.includes('konflik') || lower.includes('etag')) {
    return 'Terjadi konflik pembaruan data bersamaan di Firebase.';
  }
  if (lower.includes('fetch failed') || lower.includes('network')) {
    return 'Gangguan koneksi jaringan ke server eksternal.';
  }
  return raw.slice(0, 220);
}

async function notifyStageFailure(botToken, chatId, statusMsgId, stageName, err, extraHint = '') {
  const reason = formatErrorReason(err);
  const text =
    `❌ *PROSES TERHENTI / GAGAL*\n\n` +
    `📍 *Bagian yang gagal:* ${stageName}\n` +
    `🔍 *Penyebab:* ${reason}` +
    (extraHint ? `\n\n💡 *Saran:* ${extraHint}` : '');

  if (statusMsgId) {
    await editTelegramMessage(botToken, chatId, statusMsgId, text);
  } else {
    await sendTelegramMessage(botToken, chatId, text);
  }
}

async function handleTelegramUpdateSafe(update, env) {
  const botToken = env.TELEGRAM_BOT_TOKEN;
  const chatId =
    update.callback_query?.message?.chat?.id ||
    update.message?.chat?.id ||
    update.edited_message?.chat?.id;

  if (!chatId) return;

  if (!botToken) {
    console.error('TELEGRAM_BOT_TOKEN belum dikonfigurasi.');
    return;
  }

  try {
    await handleTelegramUpdate(update, env, botToken, chatId);
  } catch (err) {
    console.error('Unhandled error inside handleTelegramUpdate:', err);
    await notifyStageFailure(
      botToken,
      chatId,
      null,
      'Sistem Utama / Koneksi Database Sesi',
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
      `👋 *Selamat datang di Bot RekapToll!*\n\n` +
      `Kirim foto struk e-Toll langsung ke chat. Untuk Deposit Kasbon, ketik /kasbon terlebih dahulu lalu kirim bukti transfer.\n\n` +
      `AI Gemini Vision akan membaca data sesuai jenis transaksi yang dipilih:\n` +
      `• 💰 Deposit Kasbon melalui perintah /kasbon\n` +
      `• 💳 Nomor Kartu e-Toll (16 digit)\n` +
      `• 🏪 Tempat / Merchant Pembelian\n` +
      `• 💰 Nominal Top-Up\n` +
      `• 🧾 Nomor Invoice / Resi\n` +
      `• 📅 Tanggal Transaksi\n\n` +
      `*Fitur Utama:*\n` +
      `✅ Konfirmasi & koreksi data sebelum disimpan\n` +
      `📁 Auto-upload foto struk ke Google Drive per folder bulan (YYYY-MM)\n` +
      `📊 Rekap akumulasi pengeluaran kartu & total bulan berjalan.`;
    await sendTelegramMessage(botToken, chatId, welcomeText);
    return;
  }

  if (textMsg === '/kasbon' || textMsg.startsWith('/kasbon ')) {
    try {
      await savePendingSession(env, chatId, {
        awaitingKasbon: true,
        updatedAt: new Date().toISOString()
      });
    } catch (err) {
      await notifyStageFailure(botToken, chatId, null, 'Menyimpan Mode Kasbon ke Firebase', err);
      return;
    }

    await sendTelegramMessage(
      botToken,
      chatId,
      '💰 *MODE DEPOSIT KASBON AKTIF*\n\nKirim foto bukti transfer ke rekening BRI tujuan 671001021220533.\n\nKetik /batal untuk keluar dari mode Kasbon.'
    );
    return;
  }

  if (textMsg === '/batal' || textMsg === '/cancel') {
    try {
      await deletePendingSession(env, chatId);
    } catch (err) {
      await notifyStageFailure(botToken, chatId, null, 'Membatalkan Sesi di Firebase', err);
      return;
    }
    await sendTelegramMessage(botToken, chatId, '🚫 *Sesi konfirmasi/pengeditan telah dibatalkan.*');
    return;
  }

  const fileId = getPhotoFileId(msg);
  if (fileId) {
    let activeSession = null;
    try {
      activeSession = await getPendingSession(env, chatId);
    } catch (err) {
      await notifyStageFailure(botToken, chatId, null, 'Membaca Sesi Aktif dari Firebase', err);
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
    let session = null;
    try {
      session = await getPendingSession(env, chatId);
    } catch (err) {
      await notifyStageFailure(botToken, chatId, null, 'Membaca Sesi Edit dari Firebase', err);
      return;
    }

    if (session && session.awaitingAction) {
      await handlePendingEditInput(msg, session, env, botToken);
      return;
    }

    await sendTelegramMessage(botToken, chatId, '📷 Silakan kirimkan foto struk/invoice pembelian e-Toll untuk dipindai.');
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

async function editKasbonStatusMessage(botToken, chatId, messageId, text, replyMarkup = null) {
  const edited = await editTelegramMessage(botToken, chatId, messageId, text, replyMarkup);
  if (edited?.ok) return edited;

  const description = String(edited?.description || '').toLowerCase();
  if (description.includes('message is not modified')) return edited;

  console.error('Kasbon status edit failed; sending fallback message:', edited);
  const sent = await sendTelegramMessage(botToken, chatId, text, replyMarkup);
  if (!sent?.ok) console.error('Kasbon fallback notification failed:', sent);
  return sent;
}

async function handleKasbonPhotoMessage(msg, fileId, env, botToken, geminiApiKeys) {
  const chatId = msg.chat.id;
  let statusMsgId = null;
  let currentStage = 'Inisialisasi Pesan Status Telegram';

  try {
    const status = await sendTelegramMessage(
      botToken,
      chatId,
      '⌛ *Bukti transfer diterima.* Mengunduh foto dari Telegram...'
    );
    if (status?.ok && status.result?.message_id) statusMsgId = status.result.message_id;

    currentStage = 'Mengunduh Foto Bukti Transfer dari Server Telegram';
    const base64Image = await downloadTelegramFileAsBase64(botToken, fileId);

    currentStage = 'Membaca Bukti Transfer dengan AI Gemini Vision';
    await editKasbonStatusMessage(
      botToken,
      chatId,
      statusMsgId,
      '🔍 *Foto berhasil diunduh.* Gemini sedang memeriksa detail transfer dan rekening tujuan...'
    );
    const bankData = await processBankTransferOcrWithGemini(geminiApiKeys, base64Image);

    if (!bankData) {
      await editKasbonStatusMessage(
        botToken,
        chatId,
        statusMsgId,
        '❌ *Proses Terhenti di Bagian: Pembacaan AI Gemini Vision*\n\nGemini tidak mengembalikan hasil pembacaan gambar. Silakan kirim ulang foto bukti transfer.'
      );
      return;
    }

    if (bankData.isBankTransfer !== true) {
      await editKasbonStatusMessage(
        botToken,
        chatId,
        statusMsgId,
        '⛔ *Bukti transfer tidak dikenali.* Deposit belum dicatat. Pastikan foto merupakan bukti transfer bank, bukan struk top-up e-Toll.'
      );
      await deletePendingSession(env, chatId).catch(() => {});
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
        `⛔ *Rekening tujuan tidak sesuai.* Deposit tidak dicatat.\n\nBank terbaca: ${bankData.recipientBank || '-'}\nRekening terbaca: ${detectedAccount || '-'}\nBank tujuan yang diizinkan: BRI\nRekening tujuan: ${targetAccount}`
      );
      await deletePendingSession(env, chatId).catch(() => {});
      return;
    }

    const amount = Number(bankData.amount) || 0;
    const date = String(bankData.date || '');
    const ref = String(bankData.referenceId || '').trim();
    if (bankData.success !== true || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !ref) {
      await editKasbonStatusMessage(
        botToken,
        chatId,
        statusMsgId,
        `⚠️ *Data transfer belum lengkap atau status belum berhasil.*\n\n` +
        `• Status Sukses: ${bankData.success ? 'Ya' : 'Tidak terbaca'}\n` +
        `• Nominal: Rp ${amount.toLocaleString('id-ID')}\n` +
        `• Tanggal: ${date || 'Tidak terbaca'}\n` +
        `• Ref ID: ${ref || 'Tidak terbaca'}\n\n` +
        `Deposit belum dicatat. Kirim foto bukti transfer yang lebih jelas.`
      );
      return;
    }

    currentStage = 'Menyimpan Deposit Kasbon ke Firebase & Google Drive';
    await saveDepositTransfer(bankData, base64Image, env, botToken, chatId, statusMsgId);
    await deletePendingSession(env, chatId).catch(() => {});
  } catch (err) {
    console.error(`Kasbon processing error at [${currentStage}]:`, err);
    await notifyStageFailure(
      botToken,
      chatId,
      statusMsgId,
      currentStage,
      err,
      'Periksa riwayat Firebase sebelum mengirim ulang foto yang sama.'
    );
  }
}

async function handlePhotoMessage(msg, fileId, env, botToken, geminiApiKeys) {
  const chatId = msg.chat.id;
  let statusMsgId = null;
  let currentStage = 'Inisialisasi Pesan Status Telegram';

  try {
    const statusRes = await sendTelegramMessage(
      botToken,
      chatId,
      '⌛ *Foto diterima!* Mengunduh foto dari Telegram...'
    );
    if (statusRes && statusRes.ok && statusRes.result) {
      statusMsgId = statusRes.result.message_id;
    }

    currentStage = 'Mengunduh Foto Struk dari Server Telegram';
    const base64Image = await downloadTelegramFileAsBase64(botToken, fileId);

    currentStage = 'Memindai Struk dengan AI Gemini Vision';
    await editTelegramMessage(
      botToken,
      chatId,
      statusMsgId,
      '🔍 *Foto berhasil diunduh.* Memindai teks struk dengan AI Gemini Vision...'
    );

    const ocrData = await processOcrWithGemini(geminiApiKeys, base64Image);

    if (ocrData?.isBankTransfer === true) {
      await editTelegramMessage(
        botToken,
        chatId,
        statusMsgId,
        'ℹ️ *Gambar terdeteksi sebagai Bukti Transfer Bank, bukan struk e-Toll.*\n\nJika ingin mencatat Deposit Kasbon, ketik perintah /kasbon terlebih dahulu lalu kirim ulang foto bukti transfer ini.'
      );
      return;
    }

    if (!ocrData || !(Number(ocrData.amount) > 0)) {
      await editTelegramMessage(
        botToken,
        chatId,
        statusMsgId,
        '❌ *Proses Terhenti di Bagian: Pembacaan Nominal Struk (OCR)*\n\nNominal top-up tidak terbaca jelas pada gambar. Pastikan foto terang, fokus, dan tidak terpotong.'
      );
      return;
    }

    const rawEtoll = String(ocrData.etollNumber || '').replace(/\D/g, '');
    if (rawEtoll.length !== 16 || /^0+$/.test(rawEtoll)) {
      await editTelegramMessage(
        botToken,
        chatId,
        statusMsgId,
        `❌ *Proses Terhenti di Bagian: Validasi Nomor Kartu e-Toll*\n\nNomor kartu yang terbaca tidak lengkap (${rawEtoll.length} digit: ${rawEtoll || '-'}). Nomor kartu e-Toll wajib 16 digit.\n\nSilakan foto ulang bagian nomor kartu dengan lebih jelas.`
      );
      return;
    }

    const etollNumber = rawEtoll;
    const merchant = String(ocrData.merchant || 'Top Up e-Toll').trim();
    const amount = Number(ocrData.amount) || 0;
    const invoiceNumber = String(ocrData.invoiceNumber || `INV-${Date.now()}`).trim();
    const rawDate = String(ocrData.date || '').trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : getJakartaCurrentDate();

    const sessionData = {
      etollNumber,
      merchant,
      amount,
      invoiceNumber,
      date,
      fileId,
      messageId: statusMsgId,
      chatId,
      awaitingAction: null,
      isSaving: false,
      updatedAt: new Date().toISOString()
    };

    currentStage = 'Menyimpan Sesi Konfirmasi ke Firebase';
    await savePendingSession(env, chatId, sessionData);

    currentStage = 'Memeriksa Nomor Kartu di Master Data Firebase';
    const cardCheck = await findRegisteredCard(env, etollNumber);
    if (!cardCheck.registered) {
      const formatted = etollNumber.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
      await editTelegramMessage(
        botToken,
        chatId,
        statusMsgId,
        `🆕 *KARTU e-TOLL BELUM TERDAFTAR*\n\n` +
        `Nomor kartu hasil scan: ${formatted}\n` +
        `4 digit akhir: *${etollNumber.slice(-4)}*\n\n` +
        `Nomor ini tidak ditemukan di Master Data Firebase. Apakah nomor kartu ingin ditambahkan ke database?\n\n` +
        `Jika ditambahkan, kartu dibuat dengan nama sementara *Kartu baru ${etollNumber.slice(-4)}*. Nama pemegang/kendaraan dapat dilengkapi kemudian dari web.`,
        {
          inline_keyboard: [
            [
              { text: '✅ Tambahkan ke Database', callback_data: 'card_register' },
              { text: '❌ Tolak', callback_data: 'card_reject' }
            ],
            [{ text: '🚫 Batalkan Transaksi', callback_data: 'confirm_cancel' }]
          ]
        }
      );
      return;
    }

    const { text, replyMarkup } = renderConfirmationMessage(sessionData);
    await editTelegramMessage(botToken, chatId, statusMsgId, text, replyMarkup);
  } catch (err) {
    console.error(`Error processing receipt at [${currentStage}]:`, err);
    await notifyStageFailure(
      botToken,
      chatId,
      statusMsgId,
      currentStage,
      err,
      'Silakan kirim ulang foto struk beberapa saat lagi.'
    );
  }
}

function renderConfirmationMessage(session) {
  const rawEtoll = String(session.etollNumber || '').replace(/\D/g, '');
  const formattedEtoll =
    rawEtoll.length === 16 ? rawEtoll.replace(/(\d{4})(?=\d)/g, '$1 ').trim() : rawEtoll;
  const merchant = String(session.merchant || 'Top Up e-Toll').trim();
  const amount = Number(session.amount) || 0;
  const invoiceNumber = String(session.invoiceNumber || '-').trim();
  const date = String(session.date || getJakartaCurrentDate()).trim();

  const text =
    `📋 *KONFIRMASI HASIL SCAN STRUK*\n\n` +
    `Periksa kembali data berikut sebelum disimpan:\n\n` +
    `💳 *No. Kartu e-Toll:* ${formattedEtoll}\n` +
    `🏪 *Merchant:* ${merchant}\n` +
    `💰 *Nominal Topup:* *Rp ${amount.toLocaleString('id-ID')}*\n` +
    `📅 *Tanggal Transaksi:* ${date}\n` +
    `🧾 *No. Invoice/Resi:* ${invoiceNumber}\n\n` +
    `*Apakah data di atas sudah benar?*`;

  const replyMarkup = {
    inline_keyboard: [
      [
        { text: '✅ Simpan Data', callback_data: 'confirm_save' },
        { text: '❌ Batal', callback_data: 'confirm_cancel' }
      ],
      [
        { text: '💳 Ubah No Kartu', callback_data: 'edit_card' },
        { text: '📅 Ubah Tanggal', callback_data: 'edit_date' }
      ],
      [
        { text: '💰 Ubah Nominal', callback_data: 'edit_amount' },
        { text: '🏪 Ubah Merchant', callback_data: 'edit_merchant' }
      ]
    ]
  };

  return { text, replyMarkup };
}

async function handleCallbackQuery(callbackQuery, env, botToken) {
  const chatId = callbackQuery.message?.chat?.id;
  const messageId = callbackQuery.message?.message_id;
  const data = callbackQuery.data;

  if (!chatId) return;

  await answerCallbackQuery(botToken, callbackQuery.id);

  let session = null;
  try {
    session = await getPendingSession(env, chatId);
  } catch (err) {
    await notifyStageFailure(botToken, chatId, messageId, 'Membaca Sesi Konfirmasi dari Firebase', err);
    return;
  }

  if (!session) {
    await sendTelegramMessage(
      botToken,
      chatId,
      '⚠️ *Sesi konfirmasi telah kadaluarsa atau sudah diproses.* Silakan kirim ulang foto struk Anda.'
    );
    return;
  }

  if (data === 'confirm_cancel') {
    await deletePendingSession(env, chatId).catch(() => {});
    await editTelegramMessage(botToken, chatId, messageId, '❌ *Pencatatan transaksi dibatalkan.*');
    return;
  }

  if (data === 'confirm_save') {
    if (session.isSaving === true) {
      await sendTelegramMessage(botToken, chatId, '⏳ *Transaksi sedang dalam proses penyimpanan.* Mohon tunggu sebentar...');
      return;
    }
    session.isSaving = true;
    await savePendingSession(env, chatId, session).catch(() => {});

    try {
      await processFinalSave(session, env, botToken, chatId, messageId);
    } finally {
      const stillExists = await getPendingSession(env, chatId).catch(() => null);
      if (stillExists && stillExists.isSaving) {
        stillExists.isSaving = false;
        await savePendingSession(env, chatId, stillExists).catch(() => {});
      }
    }
    return;
  }

  if (data === 'card_register') {
    await registerPendingCardAndContinue(session, env, botToken, chatId, messageId);
    return;
  }

  if (data === 'card_reject') {
    await deletePendingSession(env, chatId).catch(() => {});
    await editTelegramMessage(
      botToken,
      chatId,
      messageId,
      '🚫 *Kartu baru ditolak.* Transaksi ini tidak disimpan. Nomor kartu tidak ditambahkan ke Master Data.'
    );
    return;
  }

  if (data === 'edit_card') {
    session.awaitingAction = 'card';
    await savePendingSession(env, chatId, session);
    await sendTelegramMessage(botToken, chatId, '💳 *Ketik nomor kartu baru (wajib 16 digit angka):*\nContoh: 6032980012345678');
    return;
  }

  if (data === 'edit_date') {
    session.awaitingAction = 'date';
    await savePendingSession(env, chatId, session);
    await sendTelegramMessage(botToken, chatId, '📅 *Ketik tanggal transaksi baru (Format: YYYY-MM-DD):*\nContoh: 2026-09-01');
    return;
  }

  if (data === 'edit_amount') {
    session.awaitingAction = 'amount';
    await savePendingSession(env, chatId, session);
    await sendTelegramMessage(botToken, chatId, '💰 *Ketik nominal baru (angka murni):*\nContoh: 100000');
    return;
  }

  if (data === 'edit_merchant') {
    session.awaitingAction = 'merchant';
    await savePendingSession(env, chatId, session);
    await sendTelegramMessage(botToken, chatId, '🏪 *Ketik nama merchant baru:*\nContoh: Indomaret, Tokopedia, Livin Mandiri');
    return;
  }
}

async function handlePendingEditInput(msg, session, env, botToken) {
  const chatId = msg.chat.id;
  const inputText = String(msg.text || '').trim();
  const action = session.awaitingAction;

  if (action === 'card') {
    const rawDigits = inputText.replace(/\D/g, '');
    if (rawDigits.length !== 16) {
      await sendTelegramMessage(
        botToken,
        chatId,
        `⚠️ *Nomor kartu harus tepat 16 digit angka* (Anda memasukkan ${rawDigits.length} digit).\nSilakan ketik ulang nomor kartu 16 digit yang benar.`
      );
      return;
    }
    session.etollNumber = rawDigits;
    await sendTelegramMessage(botToken, chatId, '✅ *Nomor kartu berhasil diperbarui!*');
  } else if (action === 'date') {
    const dateMatch = inputText.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (!dateMatch) {
      await sendTelegramMessage(
        botToken,
        chatId,
        '⚠️ *Format tanggal tidak valid.* Gunakan format YYYY-MM-DD (Tahun-Bulan-Tanggal).\nContoh: 2026-11-19'
      );
      return;
    }
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    const parsedDate = new Date(Date.UTC(year, month - 1, day));
    const isValidCalendarDate =
      parsedDate.getUTCFullYear() === year &&
      parsedDate.getUTCMonth() === month - 1 &&
      parsedDate.getUTCDate() === day;

    if (!isValidCalendarDate) {
      await sendTelegramMessage(
        botToken,
        chatId,
        '⚠️ *Tanggal tidak ada di kalender.* Periksa kembali bulan dan harinya (Format: YYYY-MM-DD).'
      );
      return;
    }

    session.date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    await sendTelegramMessage(botToken, chatId, `✅ *Tanggal diperbarui:* ${session.date}`);
  } else if (action === 'amount') {
    const cleanedNum = Number(inputText.replace(/[^0-9]/g, ''));
    if (!Number.isNaN(cleanedNum) && cleanedNum > 0) {
      session.amount = cleanedNum;
      await sendTelegramMessage(botToken, chatId, `✅ *Nominal diperbarui:* *Rp ${cleanedNum.toLocaleString('id-ID')}*`);
    } else {
      await sendTelegramMessage(botToken, chatId, '⚠️ *Nominal tidak valid.* Masukkan angka murni lebih dari 0, contoh: 50000.');
      return;
    }
  } else if (action === 'merchant') {
    if (!inputText) {
      await sendTelegramMessage(botToken, chatId, '⚠️ *Nama merchant tidak boleh kosong.*');
      return;
    }
    session.merchant = inputText;
    await sendTelegramMessage(botToken, chatId, `✅ *Merchant diperbarui:* *${inputText}*`);
  }

  session.awaitingAction = null;
  await savePendingSession(env, chatId, session);

  const { text, replyMarkup } = renderConfirmationMessage(session);
  await sendTelegramMessage(botToken, chatId, text, replyMarkup);
}

async function processFinalSave(session, env, botToken, chatId, messageId) {
  const rawEtoll = String(session.etollNumber || '').replace(/\D/g, '');
  if (rawEtoll.length !== 16) {
    await editTelegramMessage(
      botToken,
      chatId,
      messageId,
      '❌ *Proses Terhenti di Bagian: Validasi Nomor Kartu*\n\nNomor kartu bukan 16 digit. Silakan ubah nomor kartu terlebih dahulu.'
    );
    return;
  }

  const etollNumber = rawEtoll;
  const formattedEtoll = etollNumber.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
  const merchant = String(session.merchant || 'Top Up e-Toll').trim();
  const amount = Number(session.amount) || 0;
  const invoiceNumber = String(session.invoiceNumber || `INV-${Date.now()}`).trim();
  const date = String(session.date || '').trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    await editTelegramMessage(
      botToken,
      chatId,
      messageId,
      `❌ *Proses Terhenti di Bagian: Validasi Tanggal*\n\nFormat tanggal (${date}) tidak valid. Gunakan tombol *Ubah Tanggal* dengan format YYYY-MM-DD.`
    );
    return;
  }

  const monthFolder = date.substring(0, 7);

  let cardCheck;
  try {
    cardCheck = await findRegisteredCard(env, etollNumber);
  } catch (cardErr) {
    console.error('Master card lookup failed:', cardErr);
    await notifyStageFailure(botToken, chatId, messageId, 'Memeriksa Master Data Kartu di Firebase', cardErr);
    return;
  }

  if (!cardCheck.registered) {
    await editTelegramMessage(
      botToken,
      chatId,
      messageId,
      `🆕 *KARTU BELUM TERDAFTAR*\n\nNomor kartu ${formattedEtoll} tidak ditemukan di Master Data.\nTambahkan nomor ini ke database terlebih dahulu?`,
      {
        inline_keyboard: [
          [
            { text: '✅ Tambahkan ke Database', callback_data: 'card_register' },
            { text: '❌ Tolak', callback_data: 'card_reject' }
          ],
          [{ text: '🚫 Batalkan Transaksi', callback_data: 'confirm_cancel' }]
        ]
      }
    );
    return;
  }

  let isDuplicate;
  try {
    isDuplicate = await checkDuplicateInvoice(env, invoiceNumber, date);
  } catch (checkErr) {
    console.error('Invoice duplicate check failed:', checkErr);
    await notifyStageFailure(
      botToken,
      chatId,
      messageId,
      'Memeriksa Duplikasi Invoice di Firebase',
      checkErr,
      'Data belum disimpan agar invoice ganda tidak lolos.'
    );
    return;
  }

  if (isDuplicate) {
    const dupText =
      `⚠️ *INVOICE DUPLIKAT TERDETEKSI!*\n\n` +
      `Nomor Invoice ${invoiceNumber} sudah pernah dicatat pada bulan ${monthFolder}.\n\n` +
      `Pencatatan dibatalkan untuk menghindari duplikasi data.`;
    await editTelegramMessage(botToken, chatId, messageId, dupText);
    await deletePendingSession(env, chatId).catch(() => {});
    return;
  }

  await editTelegramMessage(botToken, chatId, messageId, '⏳ *Mengunggah foto struk ke Google Drive & menyimpan transaksi...*');

  let driveUrl = null;
  let driveErrorMsg = null;

  if (session.fileId && env.GDRIVE_WEBHOOK_URL) {
    try {
      const base64File = await downloadTelegramFileAsBase64(botToken, session.fileId);
      const cleanInv = invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
      const fileName = `${date}_${etollNumber.slice(-4)}_${cleanInv}.jpg`;

      const uploadResult = await uploadInvoiceToGDriveWebhook(env, {
        base64: base64File,
        fileName,
        folderName: monthFolder,
        mimeType: 'image/jpeg'
      });

      if (uploadResult && (uploadResult.url || uploadResult.webViewLink || uploadResult.fileUrl)) {
        driveUrl = uploadResult.url || uploadResult.webViewLink || uploadResult.fileUrl;
      } else if (uploadResult && uploadResult.status === 'error') {
        driveErrorMsg = uploadResult.message || 'Apps Script Error';
      }
    } catch (gdriveErr) {
      console.error('Google Drive Upload Error:', gdriveErr);
      driveErrorMsg = formatErrorReason(gdriveErr);
    }
  }

  const safeTxKey = `tx_${String(invoiceNumber)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 80) || Date.now()}`;

  const newTx = {
    id: safeTxKey,
    etollNumber,
    merchant,
    amount,
    invoiceNumber,
    date,
    driveFileUrl: driveUrl || '',
    source: 'Telegram Bot',
    createdAt: new Date().toISOString()
  };

  try {
    await saveTransactionToFirebase(env, newTx);
    try { await refreshKasbonMonthlyBalance(env, date.slice(0, 7)); }
    catch (snapshotErr) { console.error('Transaksi tersimpan, tetapi snapshot kasbon gagal diperbarui:', snapshotErr); }
  } catch (saveErr) {
    console.error('Firebase transaction save failed:', saveErr);

    if (String(saveErr?.message || '').includes('INVOICE_DUPLIKAT')) {
      const dupText =
        `⚠️ *INVOICE DUPLIKAT TERDETEKSI!*\n\n` +
        `Nomor Invoice ${invoiceNumber} sudah tercatat di sistem.\n\n` +
        `Pencatatan dibatalkan untuk menghindari duplikasi data.`;
      await editTelegramMessage(botToken, chatId, messageId, dupText);
      await deletePendingSession(env, chatId).catch(() => {});
      return;
    }

    await notifyStageFailure(
      botToken,
      chatId,
      messageId,
      'Menyimpan Transaksi ke Database Firebase',
      saveErr,
      'Jangan kirim ulang invoice sebagai transaksi baru sebelum memeriksa database.'
    );
    return;
  }

  let stats;
  try {
    stats = await calculateMonthlyStats(env, monthFolder, etollNumber);
  } catch (statsErr) {
    console.error('Monthly stats read failed:', statsErr);
    stats = {
      cardTotal: Number(amount) || 0,
      cardCount: 1,
      overallTotal: Number(amount) || 0,
      overallCount: 1
    };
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

  successText +=
    `\n━━━━━━━━━━━━━━━━━━━━\n` +
    `📊 *REKAP PENGISIAN BULAN INI (${monthFolder}):*\n` +
    `💳 *Kartu Ini (${etollNumber.slice(-4)}):* *Rp ${stats.cardTotal.toLocaleString('id-ID')}* (${stats.cardCount}x transaksi)\n` +
    `🌐 *Total Pengisian Bulan Ini:* *Rp ${stats.overallTotal.toLocaleString('id-ID')}* (${stats.overallCount}x transaksi)\n` +
    `━━━━━━━━━━━━━━━━━━━━\n\n` +
    `Tersinkronisasi otomatis ke Dashboard Web RekapToll!`;

  await deletePendingSession(env, chatId).catch(() => {});
  await editTelegramMessage(botToken, chatId, messageId, successText);
}

async function uploadInvoiceToGDriveWebhook(env, { base64, fileName, folderName, mimeType }) {
  const webhookUrl = env.GDRIVE_WEBHOOK_URL;
  if (!webhookUrl) return null;
  const rawFolderId = env.GDRIVE_ROOT_FOLDER_ID ? String(env.GDRIVE_ROOT_FOLDER_ID).split('?')[0].trim() : '';
  const payload = {
    base64Data: base64,
    base64,
    fileName,
    folderName,
    mimeType: mimeType || 'image/jpeg',
    rootFolderId: rawFolderId
  };

  let response;
  try {
    response = await fetchWithTimeout(
      webhookUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        redirect: 'follow'
      },
      FETCH_TIMEOUTS.gdrive
    );
  } catch (err) {
    if (err?.name === 'TimeoutError') {
      throw new Error(`Upload Google Drive timeout setelah ${Math.round(FETCH_TIMEOUTS.gdrive / 1000)} detik.`);
    }
    throw new Error(`Koneksi Google Drive gagal: ${err?.message || err}`);
  }

  const responseText = await response.text();
  if (!response.ok) throw new Error(`Webhook Google Drive HTTP ${response.status}: ${responseText.slice(0, 220)}`);
  let result;
  try {
    result = JSON.parse(responseText);
  } catch (_) {
    throw new Error(`Respons Apps Script bukan JSON: ${responseText.slice(0, 180)}`);
  }
  if (result?.success === false || result?.ok === false || result?.status === 'error') {
    throw new Error(result?.message || result?.error || 'Apps Script melaporkan upload gagal.');
  }
  return result;
}

async function calculateMonthlyStats(env, targetMonthStr, currentCardNumber) {
  const cleanCurrentCard = String(currentCardNumber || '').replace(/\D/g, '');
  const monthlyData = await fetchJsonChecked(
    getFirebaseDatabaseUrl(env, `/transactionsByMonth/${targetMonthStr}`),
    `menghitung rekap transaksi pada /transactionsByMonth/${targetMonthStr}`,
    env
  );

  if (monthlyData !== null && (typeof monthlyData !== 'object' || Array.isArray(monthlyData))) {
    throw new Error(`Data /transactionsByMonth/${targetMonthStr} bukan OBJECT; pembacaan dihentikan.`);
  }
  const transactions = Object.entries(monthlyData || {})
    .filter(([, tx]) => tx && typeof tx === 'object' && !Array.isArray(tx))
    .map(([key, tx]) => ({ ...tx, id: String(tx.id || key) }));

  let cardTotal = 0;
  let cardCount = 0;
  let overallTotal = 0;
  let overallCount = 0;
  for (const tx of transactions) {
    if (!tx || String(tx.date || '').slice(0, 7) !== targetMonthStr) continue;
    const amt = Number(String(tx.amount ?? 0).replace(/[^0-9.-]/g, '')) || 0;
    if (!(amt > 0)) continue;
    overallTotal += amt;
    overallCount += 1;
    const txCard = String(tx.etollNumber || '').replace(/\D/g, '');
    if (txCard && cleanCurrentCard && txCard === cleanCurrentCard) {
      cardTotal += amt;
      cardCount += 1;
    }
  }
  return { cardTotal, cardCount, overallTotal, overallCount };
}

async function fetchJsonChecked(url, purpose, env) {
  const res = await firebaseFetch(env, url, { method: 'GET' });
  if (!res.ok) throw new Error(`Firebase gagal ${purpose} (HTTP ${res.status}).`);
  return await res.json();
}

function buildPayloadForModel(basePayload, model) {
  if (model === 'gemini-3.8-flash') {
    return {
      ...basePayload,
      generationConfig: {
        ...basePayload.generationConfig,
        thinkingConfig: { thinkingLevel: 'low' }
      }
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
      if (attempts >= MAX_GEMINI_ATTEMPTS_PER_REQUEST) {
        break;
      }
      attempts += 1;

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const modelPayload = buildPayloadForModel(basePayload, model);

      try {
        const response = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(modelPayload)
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
        const isQuotaError =
          response.status === 429 ||
          errTxt.toLowerCase().includes('resource_exhausted') ||
          errTxt.toLowerCase().includes('quota');

        lastErr = new Error(`Gemini Key #${keyIdx + 1} (${model}) [HTTP ${response.status}]: ${errTxt.slice(0, 180)}`);

        if (isQuotaError) {
          break;
        }

        const isTransientHttp = response.status >= 500 || response.status === 408;
        if (!isTransientHttp) {
          break;
        }
      } catch (e) {
        lastErr = e;
      }
    }

    if (attempts >= MAX_GEMINI_ATTEMPTS_PER_REQUEST) {
      break;
    }
  }

  throw lastErr || new Error(`${stageLabel} gagal pada semua API Key Gemini.`);
}

async function processBankTransferOcrWithGemini(apiKeys, base64Image) {
  const promptText = `BERTINDAK SEBAGAI OCR BUKTI TRANSFER BANK INDONESIA. Baca gambar dengan teliti dan keluarkan JSON sesuai skema.

KLASIFIKASI:
- isBankTransfer = true jika gambar adalah bukti transfer antar rekening bank dan terdapat identitas bank/pengirim/penerima atau nomor rekening serta informasi transfer.
- Bukti BRI/BRImo dengan judul/status "Transfer berhasil", penerima, bank BRI, nomor rekening, nominal, tanggal, Ref ID, metode BI-FAST, BIZ ID, biaya transaksi, tujuan transaksi, atau catatan adalah BUKTI TRANSFER BANK yang valid. BI-FAST tetap transfer bank.
- Jangan menolak bukti hanya karena ada biaya admin, metode BI-FAST, BIZ ID, tujuan "Lainnya", atau catatan bebas.
- isBankTransfer = false HANYA jika jelas berupa struk pembelian/top-up e-Toll/BRIZZI/Flazz/e-money/e-wallet, struk belanja, atau bukan transaksi transfer bank.

EKSTRAKSI PENTING:
- success true jika tertulis "Transfer berhasil", "Berhasil", atau status sukses yang setara.
- recipientBank adalah bank penerima, misalnya BRI atau Bank Rakyat Indonesia.
- recipientAccount adalah nomor rekening penerima yang tercetak pada bagian Penerima, angka saja. Jangan ambil nomor rekening pengirim.
- recipientName adalah nama penerima.
- amount adalah NOMINAL transfer utama, bukan Total setelah biaya admin. Jika Nominal Rp10.000.000 dan Total Rp10.002.500, amount wajib 10000000.
- date format YYYY-MM-DD berdasarkan tanggal transaksi pada bukti.
- referenceId adalah Ref ID/nomor referensi transfer yang tercetak, pertahankan semua digit dan jangan gunakan BIZ ID jika Ref ID tersedia.
- senderName adalah nama sumber dana/pengirim.

Jangan mengarang atau melengkapi digit yang tidak terlihat. Jika nomor referensi atau rekening tidak terbaca, kembalikan string kosong untuk field tersebut. Kembalikan JSON saja.`;

  const payload = {
    contents: [
      {
        role: 'user',
        parts: [{ text: promptText }, { inlineData: { mimeType: 'image/jpeg', data: base64Image } }]
      }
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
          senderName: { type: 'STRING' }
        },
        required: ['isBankTransfer', 'success', 'recipientBank', 'recipientAccount', 'amount', 'date', 'referenceId']
      }
    }
  };

  const parsed = await callGeminiWithFallback(apiKeys, payload, 'OCR bukti transfer');
  if (!parsed) return null;
  parsed.recipientAccount = String(parsed.recipientAccount || '').replace(/\D/g, '');
  parsed.referenceId = String(parsed.referenceId || '').trim();
  parsed.recipientBank = String(parsed.recipientBank || '').trim();
  parsed.recipientName = String(parsed.recipientName || '').trim();
  parsed.senderName = String(parsed.senderName || '').trim();
  return parsed;
}

async function saveDepositTransfer(data, base64Image, env, botToken, chatId, messageId) {
  const date = String(data.date || '');
  const month = date.slice(0, 7);
  const amount = Number(data.amount) || 0;
  const ref = String(data.referenceId || '').trim();
  const safeRef = ref.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 70);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || amount <= 0 || !safeRef) {
    throw new Error('Tanggal, nominal, atau nomor referensi transfer tidak valid.');
  }

  const id = `bank_${safeRef}`;
  const itemUrl = getFirebaseDatabaseUrl(env, `/monthlyDepositHistory/${month}/${id}`);

  const existingRes = await firebaseFetch(env, itemUrl, { method: 'GET' });
  if (existingRes.ok) {
    const existingData = await existingRes.json();
    if (existingData && typeof existingData === 'object' && !Array.isArray(existingData)) {
      await editKasbonStatusMessage(
        botToken,
        chatId,
        messageId,
        `⚠️ *TRANSFER DUPLIKAT TERDETEKSI!*\n\nNomor referensi ${ref} sudah pernah dicatat. Total deposit tidak ditambah lagi.`
      );
      return;
    }
  }

  const entry = {
    id,
    date,
    amount,
    proofUrl: '',
    proofName: `KASBON_${date}_${safeRef}.jpg`,
    referenceId: ref,
    recipientBank: String(data.recipientBank || 'BRI'),
    recipientAccount: String(data.recipientAccount || '').replace(/\D/g, ''),
    recipientName: String(data.recipientName || ''),
    senderName: String(data.senderName || ''),
    source: 'bank_transfer_ai',
    createdAt: new Date().toISOString()
  };

  const inserted = await casObjectInsert(
    env,
    getFirebaseDatabaseUrl(env, `/monthlyDepositHistory/${month}`),
    entry,
    id,
    item => String(item?.referenceId || '').trim().toLowerCase() === ref.toLowerCase()
  );
  if (!inserted) {
    await editKasbonStatusMessage(botToken, chatId, messageId, `⚠️ *TRANSFER DUPLIKAT TERDETEKSI!*\n\nNomor referensi ${ref} sudah pernah dicatat. Total deposit tidak ditambah lagi.`);
    return;
  }

  let driveUrl = '';
  let driveMessage = 'Bukti Drive belum tersedia.';
  if (env.GDRIVE_WEBHOOK_URL) {
    try {
      const uploaded = await uploadInvoiceToGDriveWebhook(env, {
        base64: base64Image,
        fileName: `KASBON_${date}_${safeRef}.jpg`,
        folderName: month,
        mimeType: 'image/jpeg'
      });
      driveUrl =
        uploaded?.url ||
        uploaded?.webViewLink ||
        uploaded?.fileUrl ||
        uploaded?.driveUrl ||
        uploaded?.link ||
        uploaded?.data?.url ||
        '';
      if (!driveUrl) driveMessage = uploaded?.message || 'Apps Script tidak mengembalikan URL file.';
    } catch (err) {
      console.error('Kasbon Drive upload error:', err);
      driveMessage = formatErrorReason(err);
    }
  } else {
    driveMessage = 'GDRIVE_WEBHOOK_URL belum diatur.';
  }

  if (driveUrl) {
    await firebaseFetch(env, getFirebaseDatabaseUrl(env, `/monthlyDepositHistory/${month}/${id}/proofUrl`), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(driveUrl)
    }).catch((err) => console.error('Failed saving proofUrl to Firebase:', err));
  }

  let total = null;
  let totalError = '';
  try {
    total = await recalculateMonthlyDepositTotal(env, month);
    await refreshKasbonMonthlyBalance(env, month);
  } catch (err) {
    console.error('Kasbon saved, but monthly total recalculation failed:', err);
    totalError = formatErrorReason(err);
  }

  let feedback =
    `✅ *DEPOSIT KASBON BERHASIL DICATAT!*\n\n` +
    `💰 Nominal: *Rp ${amount.toLocaleString('id-ID')}*\n` +
    `📅 Tanggal: ${date}\n` +
    `🏦 Bank tujuan: ${data.recipientBank || 'BRI'}\n` +
    `🏦 Rekening tujuan: ${String(data.recipientAccount || '').replace(/\D/g, '')}\n` +
    `🧾 No. Referensi: ${ref}\n\n`;

  if (total !== null) {
    feedback += `📊 Total deposit bulan ${month}: *Rp ${total.toLocaleString('id-ID')}*\n`;
  } else {
    feedback += `⚠️ Deposit tersimpan di riwayat, tetapi total bulan ${month} gagal dihitung ulang (${totalError}).\n`;
  }

  feedback += driveUrl
    ? `📁 Bukti Drive: [Buka File di Google Drive](${driveUrl})\n`
    : `⚠️ Bukti Drive Gagal: ${driveMessage}\n`;

  feedback += `\nTersimpan di Firebase: monthlyDepositHistory/${month}.`;
  await editKasbonStatusMessage(botToken, chatId, messageId, feedback);
}

async function processOcrWithGemini(apiKeys, base64Image) {
  const promptText = `
Anda adalah sistem OCR multimodal khusus mengekstrak data dari invoice/struk e-Toll Indonesia (e-Money, BCA Flazz, Brizzi, Tapcash, Livin, Tokopedia, Indomaret, dll).
Jika gambar ternyata adalah bukti transfer antar rekening bank (misalnya BRI/BRImo/BCA transfer antar rekening) dan BUKAN top-up e-Toll, set isBankTransfer = true.
Ekstrak JSON:
1. isBankTransfer: true jika bukti transfer antar rekening bank, false jika struk top-up e-Toll.
2. etollNumber: 16-digit nomor kartu e-Toll/Brizzi (hanya angka).
3. merchant: Tempat/Aplikasi pembelian.
4. amount: Total nominal (angka murni).
5. invoiceNumber: Nomor resi / invoice / referensi.
6. date: Tanggal transaksi (YYYY-MM-DD).
`;

  const payload = {
    contents: [
      {
        role: 'user',
        parts: [{ text: promptText }, { inlineData: { mimeType: 'image/jpeg', data: base64Image } }]
      }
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
          date: { type: 'STRING' }
        },
        required: ['isBankTransfer', 'etollNumber', 'merchant', 'amount', 'invoiceNumber', 'date']
      }
    }
  };

  return await callGeminiWithFallback(apiKeys, payload, 'OCR struk e-Toll');
}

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

function getFirebaseDatabaseUrl(env, path = '') {
  const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
  if (projectId !== 'rekaptoll-production') {
    throw new Error('FIREBASE_PROJECT_ID harus diatur ke rekaptoll-production.');
  }
  const cleanPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  return `https://${projectId}-default-rtdb.asia-southeast1.firebasedatabase.app${cleanPath}.json`;
}

let firebaseTokenCache = { token: null, expiresAt: 0 };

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
  if (firebaseTokenCache.token && firebaseTokenCache.expiresAt > now + 120) return firebaseTokenCache.token;

  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON || !env.FIREBASE_WEB_API_KEY) {
    throw new Error('Secret FIREBASE_SERVICE_ACCOUNT_JSON dan variable FIREBASE_WEB_API_KEY wajib diatur.');
  }
  let sa;
  try {
    sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  } catch (_) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON bukan JSON valid.');
  }
  if (sa.project_id !== 'rekaptoll-production' || !sa.client_email || !sa.private_key) {
    throw new Error('Service Account tidak cocok dengan project rekaptoll-production atau tidak lengkap.');
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      sub: sa.client_email,
      aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat: now,
      exp: now + 3600,
      uid: 'rekaptoll-telegram-worker',
      bot: true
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
      body: JSON.stringify({ token: customToken, returnSecureToken: true })
    },
    FETCH_TIMEOUTS.firebase
  );
  const data = await exchange.json();
  if (!exchange.ok || !data.idToken) {
    throw new Error(`Pertukaran token Firebase gagal (HTTP ${exchange.status}): ${data.error?.message || 'respons tidak valid'}`);
  }
  firebaseTokenCache = {
    token: data.idToken,
    expiresAt: now + Math.max(0, Number(data.expiresIn || 3600) - 120)
  };
  return data.idToken;
}

async function firebaseFetch(env, url, options = {}) {
  const token = await getFirebaseIdToken(env);
  const target = new URL(url);
  target.searchParams.set('auth', token);
  return fetchWithTimeout(target.toString(), options, FETCH_TIMEOUTS.firebase);
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function casObjectUpdate(env, url, mutate, maxAttempts = 3) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const read = await firebaseFetch(env, url, { headers: { 'X-Firebase-ETag': 'true' } });
    if (!read.ok) throw new Error(`Gagal membaca data untuk CAS (HTTP ${read.status}).`);
    const etag = read.headers.get('ETag');
    if (!etag) throw new Error('Firebase tidak mengembalikan ETag; perubahan atomik dibatalkan.');
    const current = await read.json();
    const result = mutate(current);
    if (result?.abort) return { updated: false, value: current };
    const write = await firebaseFetch(env, url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'if-match': etag },
      body: JSON.stringify(result?.value ?? current)
    });
    if (write.status === 412) continue;
    if (!write.ok) throw new Error(`Gagal menyimpan perubahan atomik (HTTP ${write.status}).`);
    return { updated: true, value: result?.value ?? current };
  }
  throw new Error('Konflik perubahan bersamaan terlalu sering; silakan ulangi.');
}

async function casObjectInsert(env, url, item, key, duplicateFn, maxAttempts = 3) {
  const result = await casObjectUpdate(env, url, (current) => {
    if (current !== null && (typeof current !== 'object' || Array.isArray(current))) {
      throw new Error('Struktur Firebase bukan OBJECT; penulisan dibatalkan agar data lama tidak tertimpa.');
    }
    const object = current || {};
    if (Object.values(object).some(duplicateFn) || Object.prototype.hasOwnProperty.call(object, key)) {
      return { abort: true, value: object };
    }
    return { value: { ...object, [key]: item } };
  }, maxAttempts);
  return result.updated;
}

async function recalculateMonthlyDepositTotal(env, month) {
  const historyUrl = getFirebaseDatabaseUrl(env, `/monthlyDepositHistory/${month}`);
  const totalUrl = getFirebaseDatabaseUrl(env, `/monthlyDeposits/${month}`);

  const historyRes = await firebaseFetch(env, historyUrl, { method: 'GET' });
  if (!historyRes.ok) throw new Error(`Gagal membaca riwayat deposit (HTTP ${historyRes.status}).`);
  const history = await historyRes.json();
  if (history !== null && (typeof history !== 'object' || Array.isArray(history))) throw new Error('Riwayat deposit bukan OBJECT; total tidak dihitung.');
  const items = Object.values(history || {}).filter((item) => item && typeof item === 'object' && !Array.isArray(item));
  const total = items.reduce((sum, item) => sum + (Number(item?.amount) || 0), 0);

  const writeRes = await firebaseFetch(env, totalUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(total)
  });
  if (!writeRes.ok) throw new Error(`Gagal memperbarui total deposit (HTTP ${writeRes.status}).`);
  return total;
}

// Snapshot saldo berjalan. Hanya membaca bulan aktif dan snapshot bulan sebelumnya.
async function refreshKasbonMonthlyBalance(env, month) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw new Error('Bulan snapshot kasbon tidak valid.');
  const [year, monthNumber] = month.split('-').map(Number);
  const previousDate = new Date(year, monthNumber - 2, 1);
  const previousMonth = `${previousDate.getFullYear()}-${String(previousDate.getMonth() + 1).padStart(2, '0')}`;
  const readNode = async (path) => {
    const response = await firebaseFetch(env, getFirebaseDatabaseUrl(env, path), { method: 'GET' });
    if (!response.ok) throw new Error(`Gagal membaca ${path} (HTTP ${response.status}).`);
    return response.json();
  };
  const [openingSnapshot, txData, historyData, depositTotalValue] = await Promise.all([
    readNode(`/kasbonMonthlyBalances/${previousMonth}`),
    readNode(`/transactionsByMonth/${month}`),
    readNode(`/monthlyDepositHistory/${month}`),
    readNode(`/monthlyDeposits/${month}`)
  ]);
  if (!openingSnapshot || typeof openingSnapshot !== 'object' || Array.isArray(openingSnapshot) || !Number.isFinite(Number(openingSnapshot.closingBalance))) throw new Error(`Snapshot saldo ${previousMonth} belum tersedia/valid. Jalankan inisialisasi saldo berjalan dari aplikasi terlebih dahulu.`);
  if (txData !== null && (typeof txData !== 'object' || Array.isArray(txData))) throw new Error(`Transaksi ${month} bukan OBJECT.`);
  if (historyData !== null && (typeof historyData !== 'object' || Array.isArray(historyData))) throw new Error(`Riwayat deposit ${month} bukan OBJECT.`);
  const openingBalance = Number(openingSnapshot?.closingBalance) || 0;
  const transactions = Object.values(txData || {}).filter(tx => tx && typeof tx === 'object' && !Array.isArray(tx) && String(tx.date || '').slice(0, 7) === month);
  const deposits = Object.values(historyData || {}).filter(item => item && typeof item === 'object' && !Array.isArray(item));
  const depositTotal = deposits.length ? deposits.reduce((sum, item) => sum + (Number(item.amount) || 0), 0) : (Number(depositTotalValue) || 0);
  const spendingTotal = transactions.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
  const summary = {
    month, openingBalance, depositTotal, spendingTotal,
    closingBalance: openingBalance + depositTotal - spendingTotal,
    transactionCount: transactions.length,
    updatedAt: new Date().toISOString(), version: 1, source: 'telegram_bot'
  };
  const write = await firebaseFetch(env, getFirebaseDatabaseUrl(env, `/kasbonMonthlyBalances/${month}`), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(summary)
  });
  if (!write.ok) throw new Error(`Gagal memperbarui snapshot kasbon ${month} (HTTP ${write.status}).`);
  return summary;
}

async function getPendingSession(env, chatId) {
  const response = await firebaseFetch(env, getFirebaseDatabaseUrl(env, `/pending_sessions/${chatId}`));
  if (!response.ok) throw new Error(`Gagal membaca sesi Telegram dari Firebase (HTTP ${response.status}).`);
  return await response.json();
}

async function savePendingSession(env, chatId, sessionData) {
  const dbUrl = getFirebaseDatabaseUrl(env, `/pending_sessions/${chatId}`);
  const response = await firebaseFetch(env, dbUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sessionData)
  });
  if (!response.ok) throw new Error(`Gagal menyimpan sesi Telegram ke Firebase (HTTP ${response.status}).`);
  return true;
}

async function deletePendingSession(env, chatId) {
  const dbUrl = getFirebaseDatabaseUrl(env, `/pending_sessions/${chatId}`);
  await firebaseFetch(env, dbUrl, { method: 'DELETE' });
}

function getJakartaCurrentDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

function getJakartaCurrentMonthRange(now = new Date()) {
  const today = getJakartaCurrentDate(now);
  const month = today.slice(0, 7);
  return {
    start: `${month}-01`,
    end: `${month}-31`,
    month
  };
}

async function findRegisteredCard(env, cardNumber) {
  const cleanNumber = String(cardNumber || '').replace(/\D/g, '');
  if (cleanNumber.length !== 16) throw new Error('Nomor kartu harus 16 digit.');
  const data = await fetchJsonChecked(
    getFirebaseDatabaseUrl(env, '/cards'),
    'mencocokkan nomor kartu dengan Master Data',
    env
  );
  if (data !== null && (typeof data !== 'object' || Array.isArray(data))) throw new Error('Master /cards bukan OBJECT; pembacaan dihentikan.');
  const cards = Object.entries(data || {}).filter(([, card]) => card && typeof card === 'object' && !Array.isArray(card)).map(([key, card]) => ({ ...card, id: String(card.id || key) }));
  const match = cards.find(
    (card) =>
      card &&
      String(card.number || card.etollNumber || card.cardNumber || '').replace(/\D/g, '') === cleanNumber
  );
  return { registered: Boolean(match), card: match || null, cards };
}

async function registerPendingCardAndContinue(session, env, botToken, chatId, messageId) {
  const cleanNumber = String(session.etollNumber || '').replace(/\D/g, '');
  if (cleanNumber.length !== 16) {
    await editTelegramMessage(
      botToken,
      chatId,
      messageId,
      '❌ Nomor kartu harus 16 digit. Transaksi dibatalkan; silakan scan ulang struk.'
    );
    await deletePendingSession(env, chatId).catch(() => {});
    return;
  }

  try {
    const current = await findRegisteredCard(env, cleanNumber);
    if (!current.registered) {
      const formattedNumber = cleanNumber.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
      const newCard = {
        id: `card-${cleanNumber.slice(-4)}-${Date.now()}`,
        label: `Kartu baru ${cleanNumber.slice(-4)}`,
        nopol: '',
        number: formattedNumber,
        bank: 'Belum ditentukan',
        color: 'from-sky-600 via-blue-700 to-indigo-950'
      };
      const inserted = await casObjectInsert(
        env,
        getFirebaseDatabaseUrl(env, '/cards'),
        newCard,
        newCard.id,
        (card) =>
          String(card?.number || card?.etollNumber || card?.cardNumber || '').replace(/\D/g, '') === cleanNumber
      );
      if (!inserted) throw new Error('Kartu sudah terdaftar atau perubahan bersamaan gagal disimpan.');
    }

    session.awaitingAction = null;
    await savePendingSession(env, chatId, session);
    const { text, replyMarkup } = renderConfirmationMessage(session);
    await editTelegramMessage(
      botToken,
      chatId,
      messageId,
      `✅ *Nomor kartu ${cleanNumber.slice(-4)} sudah terdaftar di Master Data.*\n\n` + text,
      replyMarkup
    );
  } catch (err) {
    console.error('Register new card failed:', err);
    await notifyStageFailure(botToken, chatId, messageId, 'Mendaftarkan Kartu Baru ke Master Data Firebase', err);
  }
}

async function checkDuplicateInvoice(env, invoiceNumber, transactionDate) {
  const invoiceClean = String(invoiceNumber || '').trim().toLowerCase();
  if (!invoiceClean) throw new Error('Nomor invoice kosong; pemeriksaan duplikasi dibatalkan.');

  const month = /^\d{4}-\d{2}-\d{2}$/.test(String(transactionDate || ''))
    ? String(transactionDate).slice(0, 7)
    : getJakartaCurrentMonthRange().month;

  const invoiceKey = await sha256Hex(invoiceClean);
  const indexRes = await firebaseFetch(
    env,
    getFirebaseDatabaseUrl(env, `/invoiceIndex/${month}/${invoiceKey}`),
    { method: 'GET' }
  );
  if (indexRes.ok) {
    const indexed = await indexRes.json();
    if (indexed) return true;
  }

  const monthlyData = await fetchJsonChecked(
    getFirebaseDatabaseUrl(env, `/transactionsByMonth/${month}`),
    `memeriksa invoice pada /transactionsByMonth/${month}`,
    env
  );

  if (monthlyData !== null && (typeof monthlyData !== 'object' || Array.isArray(monthlyData))) throw new Error('Data transaksi bukan OBJECT; pemeriksaan duplikat dibatalkan.');
  const records = Object.values(monthlyData || {});
  return records.some((tx) => tx && String(tx.invoiceNumber || '').trim().toLowerCase() === invoiceClean);
}

async function saveTransactionToFirebase(env, transaction) {
  const dateValue = String(transaction.date || '');
  const monthKey = dateValue.slice(0, 7);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue) || !/^\d{4}-\d{2}$/.test(monthKey)) {
    throw new Error('Tanggal transaksi tidak valid untuk penyimpanan bulanan.');
  }
  if (!(Number(transaction.amount) > 0)) {
    throw new Error('Nominal transaksi harus lebih besar dari nol.');
  }
  const invoice = String(transaction.invoiceNumber || '').trim().toLowerCase();
  if (!invoice) {
    throw new Error('Nomor invoice kosong; transaksi dibatalkan.');
  }

  const invoiceKey = await sha256Hex(invoice);
  const indexItemUrl = getFirebaseDatabaseUrl(env, `/invoiceIndex/${monthKey}/${invoiceKey}`);
  const txUrl = getFirebaseDatabaseUrl(env, `/transactionsByMonth/${monthKey}/${transaction.id}`);

  const existingIndexRes = await firebaseFetch(env, indexItemUrl, { method: 'GET' });
  if (existingIndexRes.ok) {
    const existingIndex = await existingIndexRes.json();
    if (existingIndex) {
      throw new Error('INVOICE_DUPLIKAT: nomor invoice sudah tercatat.');
    }
  }

  const reserveRes = await firebaseFetch(env, indexItemUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      invoiceNumber: invoice,
      transactionId: transaction.id,
      reservedAt: new Date().toISOString()
    })
  });
  if (!reserveRes.ok) {
    throw new Error(`Gagal mereservasi index invoice (HTTP ${reserveRes.status}).`);
  }

  try {
    const res = await firebaseFetch(env, txUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(transaction)
    });
    if (!res.ok) throw new Error(`Gagal menyimpan transaksi ke Firebase (HTTP ${res.status}).`);
    return true;
  } catch (err) {
    await firebaseFetch(env, indexItemUrl, { method: 'DELETE' }).catch(() => {});
    throw err;
  }
}

async function postTelegramWithFallback(url, baseBody) {
  let response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(baseBody)
    },
    FETCH_TIMEOUTS.telegramApi
  );
  let result = await response.json();

  if (!result.ok && /parse entities|can't parse|can't find end/i.test(String(result.description || ''))) {
    const fallback = { ...baseBody, text: String(baseBody.text || '').replace(/[*_`[\]()]/g, '') };
    delete fallback.parse_mode;
    response = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fallback)
      },
      FETCH_TIMEOUTS.telegramApi
    );
    result = await response.json();
  }
  return result;
}

async function sendTelegramMessage(botToken, chatId, text, replyMarkup = null) {
  if (!botToken) throw new Error('TELEGRAM_BOT_TOKEN belum diatur.');
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
  const body = { chat_id: chatId, text: String(text || ''), parse_mode: 'Markdown' };
  if (replyMarkup) body.reply_markup = replyMarkup;
  try {
    const result = await postTelegramWithFallback(url, body);
    if (!result.ok) console.error('Telegram sendMessage rejected:', result);
    return result;
  } catch (err) {
    console.error('Send message error:', err);
    return { ok: false, description: err?.message || String(err) };
  }
}

async function editTelegramMessage(botToken, chatId, messageId, text, replyMarkup = null) {
  if (!messageId) return await sendTelegramMessage(botToken, chatId, text, replyMarkup);
  const url = `https://api.telegram.org/bot${botToken}/editMessageText`;
  const body = { chat_id: chatId, message_id: messageId, text: String(text || ''), parse_mode: 'Markdown' };
  if (replyMarkup) body.reply_markup = replyMarkup;
  try {
    const result = await postTelegramWithFallback(url, body);
    if (!result.ok) console.error('Telegram editMessageText rejected:', result);
    return result;
  } catch (err) {
    console.error('Edit message error:', err);
    return { ok: false, description: err?.message || String(err) };
  }
}

async function answerCallbackQuery(botToken, callbackQueryId) {
  const url = `https://api.telegram.org/bot${botToken}/answerCallbackQuery`;
  try {
    await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: callbackQueryId })
      },
      FETCH_TIMEOUTS.telegramMeta
    );
  } catch (err) {
    console.error('Callback error:', err);
  }
}