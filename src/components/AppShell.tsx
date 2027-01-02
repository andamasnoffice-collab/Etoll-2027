import React from 'react';
import {
  BarChart3,
  CreditCard,
  Database,
  FileSpreadsheet,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Nfc,
  Receipt,
  RefreshCw,
  Send,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import type { ActiveTab } from '../types/rekaptoll';
import { getMonthLabelIndo } from '../utils/formatters';
import { AppUpdateNotice } from './AppUpdateNotice';

interface NavItem {
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dasbor', icon: BarChart3 },
  { id: 'transactions', label: 'Transaksi', icon: Receipt },
  { id: 'monthly_recap', label: 'Rekap SPJ', icon: FileSpreadsheet, adminOnly: true },
  { id: 'master_data', label: 'Master Data', icon: CreditCard, adminOnly: true },
  { id: 'telegram', label: 'Bot Telegram', icon: Send, adminOnly: true },
  { id: 'backup_restore', label: 'Backup JSON', icon: Database, adminOnly: true },
];

const TAB_TITLES: Record<ActiveTab, string> = {
  dashboard: 'Dasbor Ringkasan',
  transactions: 'Tabel Transaksi',
  monthly_recap: 'Rekapitulasi SPJ & SPBy',
  master_data: 'Master Data Armada',
  telegram: 'Integrasi Bot Telegram',
  backup_restore: 'Backup & Pemulihan Data',
};

interface AppShellProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  selectedMonth: string;
  availableMonths: string[];
  onChangeMonth: (month: string) => void;
  isRefreshing: boolean;
  onRefresh: () => void;
  onOpenNfc: () => void;
  onLoginClick: () => void;
  onLogoutClick: () => void;
  children: React.ReactNode;
}

export function AppShell({
  activeTab,
  onSelectTab,
  selectedMonth,
  availableMonths,
  onChangeMonth,
  isRefreshing,
  onRefresh,
  onOpenNfc,
  onLoginClick,
  onLogoutClick,
  children,
}: AppShellProps) {
  const { user, isAdmin, roleLabel, connectionState } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  React.useEffect(() => {
    const handleNativeBack = () => { if (mobileMenuOpen) setMobileMenuOpen(false); };
    window.addEventListener('rekaptoll:back', handleNativeBack);
    return () => window.removeEventListener('rekaptoll:back', handleNativeBack);
  }, [mobileMenuOpen]);

  const visibleNav = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);

  const handleNavClick = (id: ActiveTab) => {
    onSelectTab(id);
    setMobileMenuOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => handleNavClick('dashboard')}
          className="text-base font-extrabold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap"
        >
          RekapToll UNS
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Tutup menu"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto custom-scrollbar">
        <p className="px-3 pb-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          Navigasi Utama
        </p>
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}

        <div className="pt-5 mt-5 border-t border-slate-200 dark:border-slate-800">
          <p className="px-3 pb-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Alat Cepat
          </p>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenNfc();
            }}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
          >
            <Nfc className="w-4 h-4 shrink-0" />
            <span>NFC Reader</span>
          </button>
        </div>
      </nav>

      <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3 shrink-0">
        <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
          <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Akses: {roleLabel}</span>
          </div>
          <p className="truncate">
            {user ? user.email : 'Data sensitif dilindungi di server'}
          </p>
          <p className="text-[11px] text-slate-400 dark:text-slate-500">
            Firestore:{' '}
            {connectionState === 'connected'
              ? 'Terhubung'
              : connectionState === 'offline'
              ? 'Offline'
              : connectionState === 'error'
              ? 'Gagal koneksi'
              : 'Memeriksa...'}
          </p>
        </div>

        <button
          type="button"
          onClick={user ? onLogoutClick : onLoginClick}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
        >
          {user ? (
            <>
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar Akun</span>
            </>
          ) : (
            <>
              <LogIn className="w-3.5 h-3.5" />
              <span>Masuk Admin</span>
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] z-30 no-print">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden no-print">
          <div
            className="absolute inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] h-full bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800 shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb/Title + Primary Actions */}
        <header className="sticky top-0 z-20 min-h-16 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 flex-1">
              <span className="hidden sm:inline text-slate-400 dark:text-slate-500 whitespace-nowrap">
                Kantor Pusat UNS
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
              title={theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={user ? onLogoutClick : onLoginClick}
              className="px-2.5 sm:px-3.5 py-2 rounded-lg text-[11px] sm:text-xs font-semibold bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0"
            >
              {user ? (isAdmin ? 'Admin Aktif' : 'Keluar') : 'Masuk'}
            </button>
          </div>
        </header>

        <AppUpdateNotice />

        {/* Workspace Toolbar (Period & Refresh) */}
        <div className="px-4 sm:px-6 pt-5 pb-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 max-w-[1320px] w-full mx-auto no-print">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>Periode {getMonthLabelIndo(selectedMonth)}</span>
            <span aria-hidden="true">·</span>
            <span>Mode {roleLabel}</span>
            <span aria-hidden="true">·</span>
            <span>Input melalui Bot Telegram</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="period-select" className="sr-only">
              Pilih Periode Bulan
            </label>
            <select
              id="period-select"
              value={selectedMonth}
              onChange={(e) => onChangeMonth(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
            >
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {getMonthLabelIndo(m)} ({m})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
          </div>
        </div>

        <main className="flex-1 px-4 sm:px-6 py-4 max-w-[1320px] w-full mx-auto">
          {children}
        </main>

        <footer className="px-4 sm:px-6 py-5 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 no-print">
          <div className="max-w-[1320px] mx-auto flex flex-col sm:flex-row justify-between gap-2">
            <span>RekapToll UNS · Kantor Pusat Universitas Sebelas Maret</span>
            <span>
              Mode Tamu hanya menampilkan data tersamar tanpa tautan bukti struk atau NIP.
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
