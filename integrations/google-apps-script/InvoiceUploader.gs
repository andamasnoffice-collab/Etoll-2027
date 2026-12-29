/**
 * RekapToll UNS — Google Apps Script invoice uploader
 *
 * Deploy as Web App:
 *   Execute as: Me
 *   Who has access: Anyone
 *
 * Before deployment, set Script Properties:
 *   GDRIVE_UPLOAD_SECRET = same high-entropy secret as Cloudflare Worker
 *   GDRIVE_ROOT_FOLDER_ID = optional existing Drive folder ID
 *
 * If GDRIVE_ROOT_FOLDER_ID is omitted, a "RekapToll UNS" folder is
 * created/found in the executing Google account's My Drive.
 */

const ROOT_FOLDER_NAME = 'RekapToll UNS';
const MAX_FILE_BYTES = 10 * 1024 * 1024;

function doGet() {
  return jsonOutput_({ ok: true, service: 'RekapToll UNS invoice uploader' });
}

function doPost(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    const expectedSecret = String(props.getProperty('GDRIVE_UPLOAD_SECRET') || '');
    if (!expectedSecret) {
      return jsonOutput_({ ok: false, error: 'Uploader secret belum dikonfigurasi.' });
    }

    const body = JSON.parse(e && e.postData && e.postData.contents || '{}');
    const suppliedSecret = String(body.uploadSecret || '');
    if (!constantTimeEqual_(expectedSecret, suppliedSecret)) {
      return jsonOutput_({ ok: false, error: 'Unauthorized.' });
    }

    const base64 = String(body.base64 || body.base64Data || '');
    if (!base64) return jsonOutput_({ ok: false, error: 'Data gambar kosong.' });

    const fileName = sanitizeFileName_(body.fileName || 'invoice.jpg');
    const monthKey = String(body.folderName || '').trim();
    if (!/^\d{4}-\d{2}$/.test(monthKey)) {
      return jsonOutput_({ ok: false, error: 'Nama folder bulan tidak valid.' });
    }

    const mimeType = String(body.mimeType || 'image/jpeg').toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
      return jsonOutput_({ ok: false, error: 'Format gambar tidak didukung.' });
    }

    const bytes = Utilities.base64Decode(base64);
    if (!bytes.length || bytes.length > MAX_FILE_BYTES) {
      return jsonOutput_({ ok: false, error: 'Ukuran gambar kosong atau melebihi 10 MB.' });
    }

    // Serialize duplicate check + create so simultaneous retries do not create two files.
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const root = getRootFolder_(props);
      const monthFolder = getOrCreateFolder_(root, monthKey);

      // Idempotency: retrying the same upload reuses the existing file.
      const existing = monthFolder.getFilesByName(fileName);
      if (existing.hasNext()) {
        const file = existing.next();
        return jsonOutput_({
          ok: true,
          reused: true,
          fileId: file.getId(),
          fileName: file.getName(),
          url: file.getUrl(),
          webViewLink: file.getUrl()
        });
      }

      const blob = Utilities.newBlob(bytes, mimeType, fileName);
      const file = monthFolder.createFile(blob);
      return jsonOutput_({
        ok: true,
        reused: false,
        fileId: file.getId(),
        fileName: file.getName(),
        url: file.getUrl(),
        webViewLink: file.getUrl()
      });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return jsonOutput_({
      ok: false,
      error: String(err && err.message || err || 'Upload gagal.')
    });
  }
}

function getRootFolder_(props) {
  const configuredId = String(props.getProperty('GDRIVE_ROOT_FOLDER_ID') || '').trim();
  if (configuredId) return DriveApp.getFolderById(configuredId);
  const folders = DriveApp.getFoldersByName(ROOT_FOLDER_NAME);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(ROOT_FOLDER_NAME);
}

function getOrCreateFolder_(parent, name) {
  const folders = parent.getFoldersByName(name);
  return folders.hasNext() ? folders.next() : parent.createFolder(name);
}

function sanitizeFileName_(value) {
  const cleaned = String(value).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return (cleaned || 'invoice.jpg').slice(0, 180);
}

function constantTimeEqual_(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function jsonOutput_(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
