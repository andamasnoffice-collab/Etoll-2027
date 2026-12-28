export function getCurrentYearMonth(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getLocalDateString(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getPreviousMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const d = new Date(y, m - 2, 1);
  return getCurrentYearMonth(d);
}

export function formatRupiah(value: number | string | null | undefined): string {
  const num = Number(value || 0);
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(num) ? num : 0);
}

export function formatNumberOnly(value: number | string | null | undefined): string {
  const num = Number(value || 0);
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(
    Number.isFinite(num) ? num : 0
  );
}

export function formatDateIndo(dateString: string | null | undefined): string {
  if (!dateString) return '-';
  const normalized = String(dateString).slice(0, 10);
  const date = new Date(`${normalized}T00:00:00`);
  if (Number.isNaN(date.getTime())) return String(dateString);
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function getMonthLabelIndo(yearMonth: string): string {
  if (!yearMonth || !/^\d{4}-\d{2}$/.test(yearMonth)) return yearMonth || '-';
  const [year, month] = yearMonth.split('-');
  const months = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember',
  ];
  const idx = parseInt(month, 10) - 1;
  return `${months[idx] || month} ${year}`;
}

export function formatCardNumber(val: string | null | undefined): string {
  if (!val) return '';
  const cleaned = String(val).replace(/\D/g, '').slice(0, 16);
  return cleaned.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export function maskCardNumber(val: string | null | undefined): string {
  const digits = String(val || '').replace(/\D/g, '');
  if (!digits) return '•••• ••••';
  return `•••• •••• •••• ${digits.slice(-4)}`;
}

export function maskInvoiceNumber(val: string | null | undefined): string {
  const str = String(val || '').trim();
  if (!str) return '—';
  if (str.length <= 4) return '••••';
  return `••••${str.slice(-4)}`;
}

export function maskNopol(val: string | null | undefined): string {
  const str = String(val || '').trim().toUpperCase();
  if (!str) return '—';
  const parts = str.split(/\s+/);
  if (parts.length >= 3) return `${parts[0]} •••• ${parts[parts.length - 1]}`;
  return `${str.slice(0, 2)} ••••`;
}

export function normalizePlate(val: string | null | undefined): string {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

/**
 * Generates a deterministic, non-reversible key for public monthlySummaries.driverSummaries
 * so raw 16-digit e-Toll card numbers are never exposed in Guest Mode collections.
 */
export function buildDriverSummaryKey(
  etollNumber: string | null | undefined,
  merchant = ''
): string {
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

export function toSafeFirestoreId(prefix: string, raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const combined = `${prefix}_${cleaned || 'item'}`.slice(0, 120);
  return /^[a-zA-Z0-9_-]+$/.test(combined) ? combined : `${prefix}_${Date.now()}`;
}

export function isValidHttpsOrEmpty(url: string | null | undefined): string {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  if (/^https:\/\//i.test(trimmed)) return trimmed.slice(0, 600);
  return '';
}

export function detectBankFromCardNumber(
  cardNum: string | null | undefined,
  merchant = ''
): { bank: string; label: string; colorHex: string } {
  const clean = String(cardNum || '').replace(/\D/g, '');
  const m = String(merchant || '').toLowerCase();

  if (
    clean.startsWith('6032') ||
    clean.startsWith('6087') ||
    clean.startsWith('6031') ||
    clean.startsWith('5899') ||
    clean.startsWith('6035') ||
    m.includes('mandiri') ||
    m.includes('e-money') ||
    m.includes('livin')
  ) {
    return { bank: 'Mandiri', label: 'Mandiri e-Money', colorHex: '#1D4ED8' };
  }
  if (
    clean.startsWith('6013') ||
    clean.startsWith('6019') ||
    clean.startsWith('6014') ||
    clean.startsWith('6015') ||
    m.includes('bca') ||
    m.includes('flazz')
  ) {
    return { bank: 'BCA', label: 'BCA Flazz', colorHex: '#0284C7' };
  }
  if (
    clean.startsWith('6018') ||
    clean.startsWith('5379') ||
    clean.startsWith('5221') ||
    m.includes('bri') ||
    m.includes('brizzi')
  ) {
    return { bank: 'BRI', label: 'BRI Brizzi', colorHex: '#0F766E' };
  }
  if (
    clean.startsWith('1515') ||
    clean.startsWith('7546') ||
    clean.startsWith('5401') ||
    m.includes('bni') ||
    m.includes('tapcash')
  ) {
    return { bank: 'BNI', label: 'BNI TapCash', colorHex: '#D97706' };
  }
  if (clean.startsWith('6030') || m.includes('jakcard') || m.includes('dki')) {
    return { bank: 'Bank DKI', label: 'DKI JakCard', colorHex: '#16A34A' };
  }

  return { bank: 'BCA', label: 'BCA Flazz', colorHex: '#0284C7' };
}

export function getGoogleDriveDirectImageUrl(url: string | null | undefined): string {
  if (!url) return '';
  const cleanUrl = String(url).trim();
  if (!/^https:\/\//i.test(cleanUrl)) return '';

  let fileId: string | null = null;
  const match1 = cleanUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (match1?.[1]) {
    fileId = match1[1];
  } else {
    const match2 = cleanUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (match2?.[1]) {
      fileId = match2[1];
    }
  }

  if (fileId) {
    return `https://drive.google.com/thumbnail?id=${fileId}&sz=w2500`;
  }
  return cleanUrl;
}

export function terbilangRupiah(value: number): string {
  const angka = [
    '',
    'Satu',
    'Dua',
    'Tiga',
    'Empat',
    'Lima',
    'Enam',
    'Tujuh',
    'Delapan',
    'Sembilan',
    'Sepuluh',
    'Sebelas',
  ];
  const num = Math.floor(Math.abs(Number(value) || 0));
  if (num === 0) return 'Nol Rupiah';

  const terbilang = (n: number): string => {
    if (n < 12) return angka[n];
    if (n < 20) return `${terbilang(n - 10)} Belas`;
    if (n < 100) return `${terbilang(Math.floor(n / 10))} Puluh ${n % 10 !== 0 ? terbilang(n % 10) : ''}`;
    if (n < 200) return `Seratus ${n - 100 !== 0 ? terbilang(n - 100) : ''}`;
    if (n < 1000) return `${terbilang(Math.floor(n / 100))} Ratus ${n % 100 !== 0 ? terbilang(n % 100) : ''}`;
    if (n < 2000) return `Seribu ${n - 1000 !== 0 ? terbilang(n - 1000) : ''}`;
    if (n < 1000000)
      return `${terbilang(Math.floor(n / 1000))} Ribu ${n % 1000 !== 0 ? terbilang(n % 1000) : ''}`;
    if (n < 1000000000)
      return `${terbilang(Math.floor(n / 1000000))} Juta ${n % 1000000 !== 0 ? terbilang(n % 1000000) : ''}`;
    if (n < 1000000000000)
      return `${terbilang(Math.floor(n / 1000000000))} Miliar ${n % 1000000000 !== 0 ? terbilang(n % 1000000000) : ''}`;
    return `${terbilang(Math.floor(n / 1000000000000))} Triliun ${
      n % 1000000000000 !== 0 ? terbilang(n % 1000000000000) : ''
    }`;
  };

  return `${terbilang(num).replace(/\s+/g, ' ').trim()} Rupiah`;
}

export function sanitizeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}
