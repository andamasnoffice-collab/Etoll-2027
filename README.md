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
- `GDRIVE_WEBHOOK_URL` (URL Web App Google Apps Script uploader)
- `GDRIVE_UPLOAD_SECRET` (Secret bersama dengan Script Property Apps Script)
- Opsional: `GDRIVE_ROOT_FOLDER_ID` (ID folder induk Drive; kosong = otomatis dibuat), `DEPOSIT_TARGET_ACCOUNT`

### Google Drive invoice uploader

Source Apps Script tersedia di `integrations/google-apps-script/InvoiceUploader.gs`.
1. Buat project Google Apps Script dan salin isi file tersebut ke editor.
2. Di **Project Settings → Script Properties**, tambahkan `GDRIVE_UPLOAD_SECRET` dengan nilai rahasia acak yang sama seperti Cloudflare Worker. Jangan masukkan secret ke repository.
3. Opsional: tambahkan `GDRIVE_ROOT_FOLDER_ID` untuk memakai folder Drive yang sudah ada. Jika kosong, script membuat/menggunakan folder `RekapToll UNS` di My Drive akun yang menjalankan script.
4. Deploy sebagai **Web app**, Execute as **Me**, akses **Anyone**. URL `/exec` hasil deployment menjadi `GDRIVE_WEBHOOK_URL` di Cloudflare Worker.
5. Tambahkan `GDRIVE_UPLOAD_SECRET` sebagai Worker Secret, lalu lakukan tes upload melalui bot.

Uploader membuat subfolder per bulan (`YYYY-MM`) dan memakai nama file dari Worker. Upload ulang dengan nama file sama akan memakai file yang sudah ada agar tidak membuat duplikat.

Catatan: Saat di-hosting di GitHub Pages (static), endpoint lokal Express (`/api/telegram/*` di `server.ts`) tidak ikut berjalan — seluruh pencatatan Bot Telegram ditangani langsung oleh Cloudflare Worker ke Cloud Firestore.
