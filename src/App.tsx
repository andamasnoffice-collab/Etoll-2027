import React from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppShell } from './components/AppShell';
import { DashboardView } from './components/DashboardView';
import { TransactionsView } from './components/TransactionsView';
import { SpjRecapView } from './components/SpjRecapView';
import { MasterDataView } from './components/MasterDataView';
import { TelegramView } from './components/TelegramView';
import { BackupRestoreView } from './components/BackupRestoreView';
import { NfcReaderModal } from './components/NfcReaderModal';
import { ToastBanner, type ToastItem } from './components/Toast';
import {
  DEFAULT_SPJ_PROFILE,
  type ActiveTab,
  type CardRecord,
  type DepositEntry,
  type MasterDriver,
  type MasterVehicle,
  type MonthlySummary,
  type PublicTransaction,
  type SpjProfile,
  type Transaction,
} from './types/rekaptoll';
import {
  fetchAdminTransactions,
  fetchAvailableSummaryMonths,
  fetchCards,
  fetchDepositHistory,
  fetchMasterDrivers,
  fetchMasterVehicles,
  fetchMonthlySummary,
  fetchPublicTransactions,
  fetchSpjProfile,
  importParsedBackupToFirestore,
} from './services/firestoreService';
import { buildSampleSeedPayload } from './services/sampleData';
import { getCurrentYearMonth } from './utils/formatters';

function RekapTollWorkspace() {
  const { authReady, isAdmin, signInWithGoogle, logout } = useAuth();
  const [activeTab, setActiveTab] = React.useState<ActiveTab>('dashboard');
  const [selectedMonth, setSelectedMonth] = React.useState<string>(getCurrentYearMonth());
  const [availableMonths, setAvailableMonths] = React.useState<string[]>([getCurrentYearMonth()]);

  const [summary, setSummary] = React.useState<MonthlySummary | null>(null);
  const [publicTxs, setPublicTxs] = React.useState<PublicTransaction[]>([]);
  const [adminTxs, setAdminTxs] = React.useState<Transaction[]>([]);
  const [allAdminTxs, setAllAdminTxs] = React.useState<Transaction[]>([]);
  const [cards, setCards] = React.useState<CardRecord[]>([]);
  const [drivers, setDrivers] = React.useState<MasterDriver[]>([]);
  const [vehicles, setVehicles] = React.useState<MasterVehicle[]>([]);
  const [deposits, setDeposits] = React.useState<DepositEntry[]>([]);
  const [spjProfile, setSpjProfile] = React.useState<SpjProfile>(DEFAULT_SPJ_PROFILE);

  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [seeding, setSeeding] = React.useState(false);
  const [showNfc, setShowNfc] = React.useState(false);
  const [toast, setToast] = React.useState<ToastItem | null>(null);

  const notify = React.useCallback(
    (message: string, type: 'success' | 'error' | 'info' = 'success') => {
      const id = Date.now();
      setToast({ id, message, type });
      window.setTimeout(() => {
        setToast((prev) => (prev?.id === id ? null : prev));
      }, 4500);
    },
    []
  );

  React.useEffect(() => {
    const handleNativeBack = () => {
      if (showNfc) { setShowNfc(false); return; }
      if (activeTab !== 'dashboard') setActiveTab('dashboard');
    };
    window.addEventListener('rekaptoll:back', handleNativeBack);
    return () => window.removeEventListener('rekaptoll:back', handleNativeBack);
  }, [activeTab, showNfc]);

  // Force guest out of admin-only tabs when logging out
  React.useEffect(() => {
    if (!isAdmin && ['monthly_recap', 'master_data', 'telegram', 'backup_restore'].includes(activeTab)) {
      setActiveTab('dashboard');
    }
  }, [isAdmin, activeTab]);

  const loadMonthData = React.useCallback(
    async (monthKey: string, adminMode: boolean, showSpinner = false) => {
      if (showSpinner) setRefreshing(true);
      else setLoading(true);
      try {
        const [months, sum, pub] = await Promise.all([
          fetchAvailableSummaryMonths(),
          fetchMonthlySummary(monthKey),
          fetchPublicTransactions(monthKey),
        ]);

        const mergedMonths = Array.from(new Set([getCurrentYearMonth(), monthKey, ...months]))
          .sort()
          .reverse();
        setAvailableMonths(mergedMonths);
        setSummary(sum);
        setPublicTxs(pub);

        if (adminMode) {
          const [txMonth, depMonth, cardList, driverList, vehicleList, profile] =
            await Promise.all([
              fetchAdminTransactions(monthKey),
              fetchDepositHistory(monthKey),
              fetchCards(),
              fetchMasterDrivers(),
              fetchMasterVehicles(),
              fetchSpjProfile(),
            ]);
          setAdminTxs(txMonth);
          setDeposits(depMonth);
          setCards(cardList);
          setDrivers(driverList);
          setVehicles(vehicleList);
          setSpjProfile(profile);
        } else {
          // Clear private state immediately when not admin
          setAdminTxs([]);
          setAllAdminTxs([]);
          setDeposits([]);
          setCards([]);
          setDrivers([]);
          setVehicles([]);
          setSpjProfile(DEFAULT_SPJ_PROFILE);
        }
      } catch (err) {
        console.error('Data load error:', err);
        notify('Gagal memuat sebagian data dari Cloud Firestore.', 'error');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [notify]
  );

  const loadMasterTabTransactions = React.useCallback(async () => {
    if (!isAdmin) return;
    try {
      const list = await fetchAdminTransactions('ALL');
      setAllAdminTxs(list);
    } catch {
      notify('Gagal memuat riwayat transaksi untuk analisis kartu.', 'error');
    }
  }, [isAdmin, notify]);

  React.useEffect(() => {
    if (!authReady) return;
    loadMonthData(selectedMonth, isAdmin);
  }, [authReady, selectedMonth, isAdmin, loadMonthData]);

  React.useEffect(() => {
    if (isAdmin && activeTab === 'master_data') {
      loadMasterTabTransactions();
    }
  }, [isAdmin, activeTab, loadMasterTabTransactions]);

  const handleLogin = async () => {
    try {
      const result = await signInWithGoogle();
      if (result.isAdmin) {
        notify(`Masuk sebagai Admin (${result.email}).`, 'success');
      } else {
        notify(
          `Akun ${result.email || ''} belum memiliki izin Admin. Anda tetap dapat mengakses Mode Tamu.`,
          'info'
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Login Google dibatalkan atau gagal.', 'error');
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
      setActiveTab('dashboard');
      notify('Anda telah keluar dan kembali ke Mode Tamu.', 'info');
    } catch {
      notify('Gagal keluar akun.', 'error');
    }
  };

  const handleSeedSample = async () => {
    if (!isAdmin || seeding) return;
    setSeeding(true);
    try {
      const payload = buildSampleSeedPayload();
      await importParsedBackupToFirestore(payload);
      await loadMonthData(selectedMonth, true, true);
      notify('Contoh data berhasil dimuat ke Cloud Firestore.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memuat contoh data.', 'error');
    } finally {
      setSeeding(false);
    }
  };

  const handleReloadMaster = async () => {
    const [cardList, driverList, vehicleList] = await Promise.all([
      fetchCards(),
      fetchMasterDrivers(),
      fetchMasterVehicles(),
    ]);
    setCards(cardList);
    setDrivers(driverList);
    setVehicles(vehicleList);
    await loadMasterTabTransactions();
    await loadMonthData(selectedMonth, true, true);
  };

  return (
    <>
      <AppShell
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        selectedMonth={selectedMonth}
        availableMonths={availableMonths}
        onChangeMonth={setSelectedMonth}
        isRefreshing={refreshing}
        onRefresh={() => loadMonthData(selectedMonth, isAdmin, true)}
        onOpenNfc={() => setShowNfc(true)}
        onLoginClick={handleLogin}
        onLogoutClick={handleLogout}
      >
        {activeTab === 'dashboard' && (
          <DashboardView
            selectedMonth={selectedMonth}
            summary={summary}
            loading={loading}
            isAdmin={isAdmin}
            seeding={seeding}
            onSeedSample={handleSeedSample}
            onGoToBackup={() => setActiveTab('backup_restore')}
            onGoToTransactions={() => setActiveTab('transactions')}
          />
        )}

        {activeTab === 'transactions' && (
          <TransactionsView
            selectedMonth={selectedMonth}
            isAdmin={isAdmin}
            loading={loading}
            publicTransactions={publicTxs}
            adminTransactions={adminTxs}
          />
        )}

        {isAdmin && activeTab === 'monthly_recap' && (
          <SpjRecapView
            selectedMonth={selectedMonth}
            transactions={adminTxs}
            cards={cards}
            deposits={deposits}
            openingBalance={summary?.openingBalance ?? 0}
            spjProfile={spjProfile}
            onProfileSaved={setSpjProfile}
            onNotify={notify}
          />
        )}

        {isAdmin && activeTab === 'master_data' && (
          <MasterDataView
            cards={cards}
            drivers={drivers}
            vehicles={vehicles}
            allTransactions={allAdminTxs.length > 0 ? allAdminTxs : adminTxs}
            onReloadMaster={handleReloadMaster}
            onNotify={notify}
          />
        )}

        {isAdmin && activeTab === 'telegram' && (
          <TelegramView
            selectedMonth={selectedMonth}
            summary={summary}
            onNotify={notify}
          />
        )}

        {isAdmin && activeTab === 'backup_restore' && (
          <BackupRestoreView
            onDataChanged={() => loadMonthData(selectedMonth, true, true)}
            onSeedSample={handleSeedSample}
            seeding={seeding}
            onNotify={notify}
          />
        )}
      </AppShell>

      {showNfc && (
        <NfcReaderModal
          isAdmin={isAdmin}
          selectedMonth={selectedMonth}
          cards={cards}
          adminTransactions={adminTxs}
          publicTransactions={publicTxs}
          onClose={() => setShowNfc(false)}
        />
      )}

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <RekapTollWorkspace />
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
