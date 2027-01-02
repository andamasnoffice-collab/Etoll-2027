# RekapToll UNS

Dasbor modern rekapitulasi SPJ e-Toll & SPBy Kantor Pusat Universitas Sebelas Maret berbasis **React + Vite + Cloud Firestore** dengan pemisahan data **Mode Tamu (tersamar)** dan **Mode Admin (penuh)**, tema terang/gelap, cetak SPJ Legal Portrait, dan integrasi Bot Telegram (Cloudflare Worker).

## Menjalankan di Lokal

```bash
npm install --legacy-peer-deps
npm run dev
```

Build produksi (static site untuk GitHub Pages):

```bash
npm run build
```

## Deploy ke GitHub Pages

Repositori ini sudah dilengkapi workflow otomatis di `.github/workflows/deploy-pages.yml` dan konfigurasi `base: './'` di `vite.config.ts` sehingga cocok untuk subpath `https://<username>.github.io/<nama-repo>/`.

1. Push kode ke branch `main` (atau `master`).
2. Di GitHub, buka **Settings → Pages → Build and deployment → Source**, lalu pilih **GitHub Actions**.
3. Tunggu workflow **Deploy RekapToll UNS to GitHub Pages** selesai di tab **Actions**.
4. **Penting untuk Login Admin:** Tambahkan domain GitHub Pages Anda (`<username>.github.io`) ke **Firebase Console → Authentication → Settings → Authorized domains** agar login Google Admin berfungsi dari situs GitHub Pages.

## Cloudflare Worker (Bot Telegram)

File Worker siap unggah tersedia di `public/rekaptoll-firestore-worker.js` (juga bisa diunduh langsung dari menu **Bot Telegram** saat login sebagai Admin).

Variabel lingkungan yang perlu diatur di Cloudflare Worker:
- `TELEGRAM_BOT_TOKEN` (Secret)
- `TELEGRAM_WEBHOOK_SECRET` (Secret)
- `GEMINI_API_KEY` (Secret)
- `FIREBASE_SERVICE_ACCOUNT_JSON` (Secret)
- `FIREBASE_WEB_API_KEY`, `FIREBASE_PROJECT_ID`, `FIRESTORE_DATABASE_ID`
- `GDRIVE_WEBHOOK_URL` (Variable; URL Web App Apps Script yang berakhiran `/exec`, opsional jika upload Drive tidak digunakan)
- `GDRIVE_WEBHOOK_SECRET` (Secret; wajib jika upload Drive aktif, nilainya harus sama dengan Script Property `WEBHOOK_SECRET` di Apps Script)
- Opsional: `GDRIVE_ROOT_FOLDER_ID`, `DEPOSIT_TARGET_ACCOUNT`

Catatan: Saat di-hosting di GitHub Pages (static), endpoint lokal Express (`/api/telegram/*` di `server.ts`) tidak ikut berjalan — seluruh pencatatan Bot Telegram ditangani langsung oleh Cloudflare Worker ke Cloud Firestore.
