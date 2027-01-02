import React from 'react';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { Download, RefreshCw } from 'lucide-react';

const RELEASE_API = 'https://api.github.com/repos/andamasnoffice-collab/Etoll-2027/releases/latest';

type Release = { tag_name?: string; html_url?: string; assets?: Array<{ name: string; browser_download_url: string }> };

function compareVersions(a: string, b: string) {
  const clean = (v: string) => v.replace(/^v/i, '').split(/[.+-]/)[0].split('.').map(n => Number(n) || 0);
  const aa = clean(a), bb = clean(b);
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
    if ((aa[i] || 0) !== (bb[i] || 0)) return (aa[i] || 0) < (bb[i] || 0) ? -1 : 1;
  }
  return 0;
}

export function AppUpdateNotice() {
  const [installed, setInstalled] = React.useState('1.0.0');
  const [release, setRelease] = React.useState<Release | null>(null);
  const [checking, setChecking] = React.useState(false);
  const [message, setMessage] = React.useState('');

  const check = React.useCallback(async () => {
    setChecking(true);
    setMessage('');
    try {
      const info = await App.getInfo();
      setInstalled(info.version || '1.0.0');
      const response = await fetch(RELEASE_API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
      if (response.status === 404) { setRelease(null); setMessage('Belum ada rilis APK resmi.'); return; }
      if (!response.ok) throw new Error('GitHub tidak dapat dihubungi.');
      const data = await response.json() as Release;
      setRelease(data);
      if (data.tag_name && compareVersions(info.version || '1.0.0', data.tag_name) >= 0) setMessage('Aplikasi sudah versi terbaru.');
    } catch {
      setMessage('Pemeriksaan update gagal. Periksa koneksi internet.');
    } finally {
      setChecking(false);
    }
  }, []);

  React.useEffect(() => { if (isNative) void check(); }, [check, isNative]);

  const latest = release?.tag_name || '';
  const apk = release?.assets?.find(a => a.name.toLowerCase().endsWith('.apk'));
  const updateAvailable = !!latest && compareVersions(installed, latest) < 0;

  if (!isNative) return null;

  return (
    <div className="mx-4 sm:mx-6 mt-3 rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 no-print">
      <div className="min-w-0 text-xs">
        <p className="font-semibold text-slate-200">RekapToll UNS · v{installed}</p>
        <p className="text-slate-400 mt-0.5">{updateAvailable ? `Versi baru ${latest} tersedia.` : message || 'Pemeriksaan versi aplikasi.'}</p>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => void check()} disabled={checking} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-2 text-xs text-slate-200 disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} /> Cek
        </button>
        {updateAvailable && (
          <button type="button" onClick={() => void Browser.open({ url: apk?.browser_download_url || release?.html_url || 'https://github.com/andamasnoffice-collab/Etoll-2027/releases/latest' })} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white">
            <Download className="h-3.5 w-3.5" /> Unduh update
          </button>
        )}
      </div>
    </div>
  );
}
