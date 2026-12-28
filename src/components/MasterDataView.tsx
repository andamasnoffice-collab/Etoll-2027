import React from 'react';
import { Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import type {
  CardRecord,
  MasterDriver,
  MasterVehicle,
  Transaction,
} from '../types/rekaptoll';
import {
  formatCardNumber,
  formatDateIndo,
  getCurrentYearMonth,
  getPreviousMonthKey,
  normalizePlate,
} from '../utils/formatters';
import {
  addCard,
  addMasterDriver,
  addMasterVehicle,
  deleteCardRecord,
  deleteMasterDriver,
  deleteMasterVehicle,
  recalculateAndPublishSummaries,
  saveCardPairingsBatch,
  updateCardRecord,
  updateMasterDriver,
  updateMasterVehicle,
} from '../services/firestoreService';

interface MasterDataViewProps {
  cards: CardRecord[];
  drivers: MasterDriver[];
  vehicles: MasterVehicle[];
  allTransactions: Transaction[];
  onReloadMaster: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type UsageSort = 'active' | 'inactive' | 'old' | 'latest' | 'number';

export function MasterDataView({
  cards,
  drivers,
  vehicles,
  allTransactions,
  onReloadMaster,
  onNotify,
}: MasterDataViewProps) {
  const [showAddCard, setShowAddCard] = React.useState(false);
  const [newCard, setNewCard] = React.useState({
    label: '',
    nopol: '',
    number: '',
    bank: 'BCA',
    nfcUid: '',
  });
  const [newDriverName, setNewDriverName] = React.useState('');
  const [newVehiclePlate, setNewVehiclePlate] = React.useState('');
  const [drafts, setDrafts] = React.useState<Record<string, { label?: string; nopol?: string }>>({});
  const [busy, setBusy] = React.useState(false);
  const [usageSort, setUsageSort] = React.useState<UsageSort>('active');

  // Inline modals instead of window.prompt / window.confirm
  const [editingCard, setEditingCard] = React.useState<CardRecord | null>(null);
  const [editItem, setEditItem] = React.useState<{
    kind: 'driver' | 'vehicle';
    record: MasterDriver | MasterVehicle;
    value: string;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState<{
    kind: 'card' | 'driver' | 'vehicle';
    id: string;
    label: string;
  } | null>(null);

  const hasDraftChanges = Object.keys(drafts).length > 0;

  const effectiveCards = React.useMemo(
    () =>
      cards.map((c) => ({
        ...c,
        label: drafts[c.id]?.label ?? c.label,
        nopol: drafts[c.id]?.nopol ?? c.nopol,
      })),
    [cards, drafts]
  );

  const driverCounts = React.useMemo(() => {
    const map: Record<string, number> = {};
    effectiveCards.forEach((c) => {
      const name = c.label.trim();
      if (name) map[name] = (map[name] || 0) + 1;
    });
    return map;
  }, [effectiveCards]);

  const duplicateDrivers = Object.entries(driverCounts).filter(([, count]) => count > 1);

  const stageField = (cardId: string, field: 'label' | 'nopol', value: string) => {
    if (field === 'nopol') {
      const plate = normalizePlate(value);
      if (
        plate &&
        effectiveCards.some((c) => c.id !== cardId && normalizePlate(c.nopol) === plate)
      ) {
        onNotify(`Nomor polisi ${plate} sudah dipakai kartu lain.`, 'error');
        return;
      }
      setDrafts((prev) => ({
        ...prev,
        [cardId]: { ...prev[cardId], nopol: plate },
      }));
    } else {
      setDrafts((prev) => ({
        ...prev,
        [cardId]: { ...prev[cardId], label: value },
      }));
    }
  };

  const handleSavePairings = async () => {
    if (!hasDraftChanges) return;
    setBusy(true);
    try {
      const updates = Object.entries(drafts)
        .map(([cardId, diff]) => {
          const card = cards.find((c) => c.id === cardId);
          if (!card) return null;
          return {
            card,
            label: diff.label ?? card.label,
            nopol: diff.nopol ?? card.nopol,
          };
        })
        .filter((x): x is { card: CardRecord; label: string; nopol: string } => Boolean(x));

      await saveCardPairingsBatch(updates);
      setDrafts({});
      await onReloadMaster();
      await recalculateAndPublishSummaries();
      onNotify('Seluruh pasangan kartu berhasil disimpan dan dipublikasikan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan pasangan.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = newCard.number.replace(/\D/g, '');
    if (digits.length !== 16) {
      onNotify('Nomor kartu e-Toll wajib tepat 16 digit.', 'error');
      return;
    }
    if (cards.some((c) => c.number.replace(/\D/g, '') === digits)) {
      onNotify('Nomor kartu tersebut sudah terdaftar.', 'error');
      return;
    }
    const plate = normalizePlate(newCard.nopol);
    if (plate && cards.some((c) => normalizePlate(c.nopol) === plate)) {
      onNotify(`Nopol ${plate} sudah terpasang pada kartu lain.`, 'error');
      return;
    }

    setBusy(true);
    try {
      await addCard(newCard);
      setNewCard({ label: '', nopol: '', number: '', bank: 'BCA', nfcUid: '' });
      setShowAddCard(false);
      await onReloadMaster();
      onNotify('Kartu e-Toll baru berhasil ditambahkan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah kartu.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newDriverName.trim();
    if (!clean) return;
    if (drivers.some((d) => d.name.toLowerCase() === clean.toLowerCase())) {
      onNotify('Nama driver sudah terdaftar.', 'error');
      return;
    }
    setBusy(true);
    try {
      await addMasterDriver(clean);
      setNewDriverName('');
      await onReloadMaster();
      onNotify('Driver baru berhasil ditambahkan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah driver.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    const plate = normalizePlate(newVehiclePlate);
    if (!plate) return;
    if (vehicles.some((v) => normalizePlate(v.plate) === plate)) {
      onNotify('Nomor polisi sudah terdaftar.', 'error');
      return;
    }
    setBusy(true);
    try {
      await addMasterVehicle(plate);
      setNewVehiclePlate('');
      await onReloadMaster();
      onNotify('Kendaraan baru berhasil ditambahkan.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah kendaraan.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCardEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCard) return;
    const digits = editingCard.number.replace(/\D/g, '');
    if (digits.length !== 16) {
      onNotify('Nomor kartu e-Toll wajib tepat 16 digit.', 'error');
      return;
    }
    if (
      cards.some(
        (c) => c.id !== editingCard.id && c.number.replace(/\D/g, '') === digits
      )
    ) {
      onNotify('Nomor kartu e-Toll tersebut sudah terdaftar pada kartu lain.', 'error');
      return;
    }
    setBusy(true);
    try {
      await updateCardRecord(editingCard);
      setEditingCard(null);
      await onReloadMaster();
      await recalculateAndPublishSummaries();
      onNotify('Data kartu berhasil diperbarui.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui kartu.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItem) return;
    const val = editItem.kind === 'vehicle' ? normalizePlate(editItem.value) : editItem.value.trim();
    if (!val) return;
    if (editItem.kind === 'driver') {
      const rec = editItem.record as MasterDriver;
      if (
        drivers.some(
          (d) => d.id !== rec.id && d.name.trim().toLowerCase() === val.toLowerCase()
        )
      ) {
        onNotify('Nama driver tersebut sudah terdaftar.', 'error');
        return;
      }
    } else {
      const rec = editItem.record as MasterVehicle;
      if (
        vehicles.some(
          (v) => v.id !== rec.id && normalizePlate(v.plate) === val
        )
      ) {
        onNotify('Nomor polisi tersebut sudah terdaftar.', 'error');
        return;
      }
    }
    setBusy(true);
    try {
      if (editItem.kind === 'driver') {
        const rec = editItem.record as MasterDriver;
        const linked = cards.filter((c) => c.label.trim() === rec.name.trim());
        await updateMasterDriver(rec, val, linked);
      } else {
        const rec = editItem.record as MasterVehicle;
        const linked = cards.filter(
          (c) => normalizePlate(c.nopol) === normalizePlate(rec.plate)
        );
        await updateMasterVehicle(rec, val, linked);
      }
      setEditItem(null);
      await onReloadMaster();
      await recalculateAndPublishSummaries();
      onNotify('Data master & relasi kartu berhasil diperbarui.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui data master.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteDelete = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      if (confirmDelete.kind === 'card') {
        await deleteCardRecord(confirmDelete.id);
        await recalculateAndPublishSummaries();
      } else if (confirmDelete.kind === 'driver') {
        const linked = cards.some(
          (c) => c.label.trim().toLowerCase() === confirmDelete.label.trim().toLowerCase()
        );
        if (linked) {
          onNotify('Lepas pasangan driver dari kartu terlebih dahulu sebelum menghapus.', 'error');
          setConfirmDelete(null);
          setBusy(false);
          return;
        }
        await deleteMasterDriver(confirmDelete.id);
      } else {
        const linked = cards.some(
          (c) => normalizePlate(c.nopol) === normalizePlate(confirmDelete.label)
        );
        if (linked) {
          onNotify('Lepas pasangan kendaraan dari kartu terlebih dahulu sebelum menghapus.', 'error');
          setConfirmDelete(null);
          setBusy(false);
          return;
        }
        await deleteMasterVehicle(confirmDelete.id);
      }
      setConfirmDelete(null);
      await onReloadMaster();
      onNotify('Data berhasil dihapus.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus data.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // Activity Comparison Stats
  const activity = React.useMemo(() => {
    const now = new Date();
    const curMonth = getCurrentYearMonth(now);
    const prevMonth = getPreviousMonthKey(curMonth);
    const threeMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 3, 1);

    const stats = cards.map((card) => {
      const digits = card.number.replace(/\D/g, '');
      const linked = allTransactions.filter(
        (t) => t.etollNumber.replace(/\D/g, '') === digits
      );
      const thisMonth = linked.filter((t) => t.monthKey === curMonth).length;
      const lastMonth = linked.filter((t) => t.monthKey === prevMonth).length;
      const latestDate = linked
        .map((t) => t.date)
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        .sort()
        .pop();
      const latestObj = latestDate ? new Date(`${latestDate}T00:00:00`) : null;
      const idleThreeMonths = !latestObj || latestObj < threeMonthsAgo;
      const status = idleThreeMonths
        ? 'Tidak top-up ≥ 3 bln'
        : thisMonth > 0
        ? 'Aktif bulan ini'
        : lastMonth > 0
        ? 'Tidak aktif bulan ini'
        : 'Belum ada transaksi';
      return { card, thisMonth, lastMonth, latestDate, idleThreeMonths, status };
    });

    const countActive = stats.filter((s) => s.thisMonth > 0).length;
    const countInactive = stats.filter((s) => s.thisMonth === 0 && s.lastMonth > 0).length;
    const countOld = stats.filter((s) => s.idleThreeMonths).length;

    const sorted = [...stats].sort((a, b) => {
      if (usageSort === 'active') return b.thisMonth - a.thisMonth || b.lastMonth - a.lastMonth;
      if (usageSort === 'inactive')
        return (
          Number(b.thisMonth === 0 && b.lastMonth > 0) -
            Number(a.thisMonth === 0 && a.lastMonth > 0) || b.lastMonth - a.lastMonth
        );
      if (usageSort === 'old')
        return (
          Number(b.idleThreeMonths) - Number(a.idleThreeMonths) ||
          (a.latestDate || '').localeCompare(b.latestDate || '')
        );
      if (usageSort === 'latest') return (b.latestDate || '').localeCompare(a.latestDate || '');
      return a.card.number.localeCompare(b.card.number);
    });

    return { curMonth, prevMonth, countActive, countInactive, countOld, sorted };
  }, [cards, allTransactions, usageSort]);

  return (
    <div className="space-y-6">
      {/* Add Master Section */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Kelola Master Kartu, Driver & Kendaraan
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {cards.length} kartu · {drivers.length} driver · {vehicles.length} kendaraan
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddCard((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
            >
              {showAddCard ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{showAddCard ? 'Tutup Form' : 'Tambah Kartu'}</span>
            </button>
            <button
              type="button"
              disabled={!hasDraftChanges || busy}
              onClick={handleSavePairings}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 text-white text-xs font-semibold transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Simpan Pasangan</span>
            </button>
          </div>
        </div>

        {showAddCard && (
          <form
            onSubmit={handleAddCard}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pb-4 border-b border-slate-200 dark:border-slate-800 text-xs"
          >
            <input
              type="text"
              placeholder="Nama Driver"
              value={newCard.label}
              onChange={(e) => setNewCard({ ...newCard, label: e.target.value })}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
              required
            />
            <input
              type="text"
              placeholder="No. Polisi (AD 1214 XU)"
              value={newCard.nopol}
              onChange={(e) => setNewCard({ ...newCard, nopol: e.target.value.toUpperCase() })}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono uppercase"
              required
            />
            <input
              type="text"
              placeholder="16 Digit e-Toll"
              value={newCard.number}
              onChange={(e) =>
                setNewCard({ ...newCard, number: formatCardNumber(e.target.value) })
              }
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono"
              required
            />
            <select
              value={newCard.bank}
              onChange={(e) => setNewCard({ ...newCard, bank: e.target.value })}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
            >
              <option value="BCA">BCA Flazz</option>
              <option value="Mandiri">Mandiri e-Money</option>
              <option value="BRI">BRI Brizzi</option>
              <option value="BNI">BNI TapCash</option>
              <option value="Bank DKI">Bank DKI JakCard</option>
            </select>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
            >
              Simpan Kartu
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <form onSubmit={handleAddDriver} className="flex gap-2">
            <input
              type="text"
              value={newDriverName}
              onChange={(e) => setNewDriverName(e.target.value)}
              placeholder="Tambah nama driver baru..."
              className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              + Driver
            </button>
          </form>
          <form onSubmit={handleAddVehicle} className="flex gap-2">
            <input
              type="text"
              value={newVehiclePlate}
              onChange={(e) => setNewVehiclePlate(e.target.value.toUpperCase())}
              placeholder="Tambah nomor polisi (AD 1214 XU)..."
              className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono uppercase"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              + Nopol
            </button>
          </form>
        </div>

        {duplicateDrivers.length > 0 && (
          <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
            <strong>Perlu dicek:</strong> driver memegang lebih dari satu kartu —{' '}
            {duplicateDrivers.map(([name, cnt]) => `${name} (${cnt} kartu)`).join(', ')}.
          </div>
        )}

        {/* Pairing Table */}
        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left text-xs border-collapse min-w-[660px]">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold">
                <th className="py-2.5 px-3">Kartu</th>
                <th className="py-2.5 px-3">Driver</th>
                <th className="py-2.5 px-3">Kendaraan (Nopol)</th>
                <th className="py-2.5 px-3">Pemeriksaan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {effectiveCards.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    Belum ada kartu e-Toll terdaftar.
                  </td>
                </tr>
              ) : (
                effectiveCards.map((card) => {
                  const usedPlatesElsewhere = new Set(
                    effectiveCards
                      .filter((other) => other.id !== card.id && normalizePlate(other.nopol))
                      .map((other) => normalizePlate(other.nopol))
                  );
                  const count = driverCounts[card.label.trim()] || 0;
                  return (
                    <tr key={card.id}>
                      <td className="py-2.5 px-3">
                        <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          •••• {card.number.replace(/\D/g, '').slice(-4)}
                        </p>
                        <p className="text-[11px] text-slate-500">{card.bank}</p>
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          aria-label={`Driver untuk ${card.number}`}
                          value={card.label}
                          onChange={(e) => stageField(card.id, 'label', e.target.value)}
                          className="w-full min-w-[180px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
                        >
                          <option value="">-- Pilih driver --</option>
                          {card.label && !drivers.some((d) => d.name === card.label) && (
                            <option value={card.label}>{card.label}</option>
                          )}
                          {drivers.map((d) => (
                            <option key={d.id} value={d.name}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          aria-label={`Nopol untuk ${card.number}`}
                          value={card.nopol}
                          onChange={(e) => stageField(card.id, 'nopol', e.target.value)}
                          className="w-full min-w-[140px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono"
                        >
                          <option value="">-- Pilih nopol --</option>
                          {card.nopol &&
                            !vehicles.some(
                              (v) => normalizePlate(v.plate) === normalizePlate(card.nopol)
                            ) && <option value={card.nopol}>{card.nopol}</option>}
                          {vehicles
                            .filter(
                              (v) =>
                                normalizePlate(v.plate) === normalizePlate(card.nopol) ||
                                !usedPlatesElsewhere.has(normalizePlate(v.plate))
                            )
                            .map((v) => (
                              <option key={v.id} value={v.plate}>
                                {v.plate}
                              </option>
                            ))}
                        </select>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                        {count > 1 ? (
                          <span className="text-amber-700 dark:text-amber-400 font-semibold">
                            {count} kartu untuk driver ini
                          </span>
                        ) : (
                          '1 kartu'
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Card Activity Comparison */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Perbandingan Aktivitas Kartu e-Toll
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Bulan ini: {activity.curMonth} · Bulan sebelumnya: {activity.prevMonth}
            </p>
          </div>
          <select
            value={usageSort}
            onChange={(e) => setUsageSort(e.target.value as UsageSort)}
            aria-label="Urutkan aktivitas kartu"
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
          >
            <option value="active">Paling aktif bulan ini</option>
            <option value="inactive">Tidak aktif bulan ini</option>
            <option value="old">Tidak top-up ≥ 3 bulan</option>
            <option value="latest">Top-up terakhir terbaru</option>
            <option value="number">Nomor kartu A–Z</option>
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left">
          <button
            type="button"
            onClick={() => setUsageSort('active')}
            className={`p-3.5 rounded-lg border text-left transition-colors ${
              usageSort === 'active'
                ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/25'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
            }`}
          >
            <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
              Aktif bulan ini
            </p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
              {activity.countActive}
            </p>
          </button>
          <button
            type="button"
            onClick={() => setUsageSort('inactive')}
            className={`p-3.5 rounded-lg border text-left transition-colors ${
              usageSort === 'inactive'
                ? 'border-amber-600 bg-amber-50 dark:bg-amber-950/25'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
            }`}
          >
            <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">
              Tidak aktif bulan ini
            </p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
              {activity.countInactive}
            </p>
          </button>
          <button
            type="button"
            onClick={() => setUsageSort('old')}
            className={`p-3.5 rounded-lg border text-left transition-colors ${
              usageSort === 'old'
                ? 'border-red-600 bg-red-50 dark:bg-red-950/25'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
            }`}
          >
            <p className="text-xs text-red-700 dark:text-red-400 font-medium">
              Tidak top-up ≥ 3 bulan
            </p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
              {activity.countOld}
            </p>
          </button>
        </div>

        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left text-xs border-collapse min-w-[660px]">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold">
                <th className="py-2 px-3 w-10">No</th>
                <th className="py-2 px-3">Kartu</th>
                <th className="py-2 px-3">Driver / Nopol</th>
                <th className="py-2 px-3 text-center">Bulan Ini</th>
                <th className="py-2 px-3 text-center">Bulan Lalu</th>
                <th className="py-2 px-3">Terakhir</th>
                <th className="py-2 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {activity.sorted.map((item, idx) => (
                <tr key={item.card.id}>
                  <td className="py-2 px-3 font-mono text-slate-500">{idx + 1}</td>
                  <td className="py-2 px-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    •••• {item.card.number.replace(/\D/g, '').slice(-4)}
                  </td>
                  <td className="py-2 px-3">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {item.card.label || '—'}
                    </span>
                    <span className="text-slate-500 font-mono"> · {item.card.nopol || '—'}</span>
                  </td>
                  <td className="py-2 px-3 text-center font-mono tabular-nums">{item.thisMonth}</td>
                  <td className="py-2 px-3 text-center font-mono tabular-nums">{item.lastMonth}</td>
                  <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-400">
                    {item.latestDate ? formatDateIndo(item.latestDate) : 'Belum ada'}
                  </td>
                  <td
                    className={`py-2 px-3 font-medium ${
                      item.idleThreeMonths
                        ? 'text-red-700 dark:text-red-400'
                        : item.thisMonth > 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {item.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3 Separate Master Registries */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Master Driver</h4>
            <span className="text-xs font-mono text-slate-500">{drivers.length}</span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 custom-scrollbar">
            {drivers.map((d) => (
              <div key={d.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                  {d.name}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Edit ${d.name}`}
                    onClick={() => setEditItem({ kind: 'driver', record: d, value: d.name })}
                    className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Hapus ${d.name}`}
                    onClick={() => setConfirmDelete({ kind: 'driver', id: d.id, label: d.name })}
                    className="p-1 rounded text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Master Kartu</h4>
            <span className="text-xs font-mono text-slate-500">{cards.length}</span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 custom-scrollbar">
            {cards.map((c) => (
              <div key={c.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {c.number}
                  </p>
                  <p className="text-[11px] text-slate-500">{c.bank}</p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Edit kartu ${c.number}`}
                    onClick={() => setEditingCard({ ...c })}
                    className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Hapus kartu ${c.number}`}
                    onClick={() => setConfirmDelete({ kind: 'card', id: c.id, label: c.number })}
                    className="p-1 rounded text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Master Kendaraan
            </h4>
            <span className="text-xs font-mono text-slate-500">{vehicles.length}</span>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 custom-scrollbar">
            {vehicles.map((v) => (
              <div key={v.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {v.plate}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Edit ${v.plate}`}
                    onClick={() => setEditItem({ kind: 'vehicle', record: v, value: v.plate })}
                    className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Hapus ${v.plate}`}
                    onClick={() => setConfirmDelete({ kind: 'vehicle', id: v.id, label: v.plate })}
                    className="p-1 rounded text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Edit Card Modal */}
      {editingCard && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCardEdit}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] p-5 space-y-4 text-xs shadow-2xl"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Edit Data Kartu e-Toll
            </h3>
            <label className="block space-y-1">
              <span className="text-slate-500">Nomor 16 Digit</span>
              <input
                type="text"
                value={editingCard.number}
                onChange={(e) =>
                  setEditingCard({ ...editingCard, number: formatCardNumber(e.target.value) })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono"
                required
              />
            </label>
            <label className="block space-y-1">
              <span className="text-slate-500">Bank Penerbit</span>
              <select
                value={editingCard.bank}
                onChange={(e) => setEditingCard({ ...editingCard, bank: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
              >
                <option value="BCA">BCA Flazz</option>
                <option value="Mandiri">Mandiri e-Money</option>
                <option value="BRI">BRI Brizzi</option>
                <option value="BNI">BNI TapCash</option>
                <option value="Bank DKI">Bank DKI JakCard</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-slate-500">UID NFC (opsional)</span>
              <input
                type="text"
                value={editingCard.nfcUid}
                onChange={(e) => setEditingCard({ ...editingCard, nfcUid: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 font-mono"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingCard(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-blue-700 text-white font-semibold"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Driver/Vehicle Modal */}
      {editItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditMaster}
            className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] p-5 space-y-4 text-xs shadow-2xl"
          >
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {editItem.kind === 'driver' ? 'Ubah Nama Driver' : 'Ubah Nomor Polisi'}
            </h3>
            <input
              type="text"
              value={editItem.value}
              onChange={(e) => setEditItem({ ...editItem, value: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100"
              autoFocus
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditItem(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-blue-700 text-white font-semibold"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] p-5 space-y-4 text-xs shadow-2xl">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Konfirmasi Hapus
            </h3>
            <p className="text-slate-600 dark:text-slate-400">
              Hapus <strong className="text-slate-900 dark:text-slate-100">{confirmDelete.label}</strong> dari master data?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleExecuteDelete}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold"
              >
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
