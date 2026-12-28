# Deploy Cloudflare Worker — Etoll-2027

GitHub Pages hanya menyajikan frontend statis. Worker ini menangani webhook Telegram, OCR/konfirmasi struk, penulisan Firestore, dan endpoint notifikasi dashboard.

## 1. Buat Worker di Cloudflare

1. Masuk Cloudflare Dashboard → Workers & Pages.
2. Buat Worker dengan nama **etoll-2027-telegram** atau deploy melalui GitHub Actions.
3. Pada repository GitHub, tambahkan Actions Secrets:
   - `CLOUDFLARE_API_TOKEN`: token API Cloudflare dengan izin Workers Scripts:Edit dan Account:Read.
   - `CLOUDFLARE_ACCOUNT_ID`: Account ID Cloudflare.
4. Jalankan workflow **Deploy Telegram Worker to Cloudflare** secara manual dari branch perbaikan. Setelah workflow sukses, catat URL `https://etoll-2027-telegram.<subdomain>.workers.dev`.

## 2. Atur Variables dan Secrets di Cloudflare

Worker → Settings → Variables and Secrets:

**Secrets**
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET` (8–256 karakter, hanya huruf/angka/underscore/hyphen)
- `GEMINI_API_KEY` (atau `GEMINI_API_KEY_1` sampai `GEMINI_API_KEY_5`)
- `FIREBASE_SERVICE_ACCOUNT_JSON` (service account JSON dari project Firebase yang sama)

**Variables**
- `FIREBASE_WEB_API_KEY`
- `FIREBASE_PROJECT_ID=intense-sign-hm2sj`
- `FIRESTORE_DATABASE_ID=ai-studio-a8786249-98d6-4637-9e8e-8007a90b522a`
- `TELEGRAM_ADMIN_CHAT_ID`
- `ALLOWED_ORIGINS=https://andamasnoffice-collab.github.io`
- Opsional: `GDRIVE_WEBHOOK_URL`, `GDRIVE_ROOT_FOLDER_ID`, `DEPOSIT_TARGET_ACCOUNT`

Jangan memasukkan token atau service-account JSON ke Git, file frontend, atau variable publik. Bila GitHub Pages memakai custom domain, tambahkan origin tersebut ke `ALLOWED_ORIGINS`.

## 3. Daftarkan webhook Telegram

Setelah Worker aktif, panggil Telegram Bot API `setWebhook` dengan:
- URL: `https://<worker-url>/api/telegram/webhook`
- `secret_token`: nilai yang sama dengan `TELEGRAM_WEBHOOK_SECRET`

Telegram mengirim secret melalui header `X-Telegram-Bot-Api-Secret-Token`; Worker memvalidasinya sebelum memproses update.

## 4. Hubungkan frontend

Di GitHub repository → Settings → Secrets and variables → Actions → Variables, buat:
- `CLOUDFLARE_WORKER_URL` = URL Worker lengkap, tanpa slash di akhir.

Jalankan ulang workflow **Deploy RekapToll UNS to GitHub Pages**. Frontend akan mengirim permintaan status/notifikasi ke Worker memakai Firebase ID token dari sesi Admin. Endpoint dashboard membatasi akses ke akun owner terverifikasi `andamasnoffice@gmail.com`.

## 5. Pemeriksaan

- Buka `https://<worker-url>/health`: harus mengembalikan JSON `ok: true`.
- Buka tab Bot Telegram sebagai owner: status Worker harus terbaca.
- Aktifkan UID `rekaptoll-telegram-worker` dari panel Bot Telegram sebelum mengirim struk.
- Kirim `/start` ke bot, lalu kirim satu foto struk uji.
- Pastikan transaksi muncul di Firestore, data tamu hanya berisi field tersamar, dan invoice yang sama ditolak sebagai duplikat.

## Batasan deployment

Saya dapat menyiapkan source dan workflow pada GitHub, tetapi deployment Cloudflare aktual membutuhkan Cloudflare API Token/Account ID yang hanya boleh disimpan sebagai GitHub Actions Secrets milik Anda. Saya tidak meminta Anda menempelkan secret di chat. Riwayat event panel dashboard belum disimpan persisten oleh Worker; gunakan Cloudflare Logs untuk audit webhook sampai penyimpanan event terproteksi ditambahkan.
