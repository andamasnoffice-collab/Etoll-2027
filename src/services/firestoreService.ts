import {
  collection,
  deleteDoc,
  documentId,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  orderBy,
  startAfter,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  DEFAULT_SPJ_PROFILE,
  type BankSummaryItem,
  type CardRecord,
  type DailySummaryItem,
  type DepositEntry,
  type DriverSummaryItem,
  type MasterDriver,
  type MasterVehicle,
  type MonthlySummary,
  type PublicTransaction,
  type SpjProfile,
  type TelegramEvent,
  type Transaction,
} from '../types/rekaptoll';
import {
  buildDriverSummaryKey,
  detectBankFromCardNumber,
  formatCardNumber,
  getCurrentYearMonth,
  isValidHttpsOrEmpty,
  maskCardNumber,
  maskInvoiceNumber,
  maskNopol,
  normalizePlate,
  toSafeFirestoreId,
} from '../utils/formatters';

// ---------- Helpers ----------
function cleanStr(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function buildDriverNameMap(cards: CardRecord[]): Map<string, CardRecord> {
  const map = new Map<string, CardRecord>();
  cards.forEach((c) => {
    const digits = c.number.replace(/\D/g, '');
    if (digits) map.set(digits, c);
  });
  return map;
}

export function buildPublicTransactionPayload(
  tx: Transaction,
  cardMap: Map<string, CardRecord>
) {
  const digits = tx.etollNumber.replace(/\D/g, '');
  const matchedCard = cardMap.get(digits);
  const bankInfo = detectBankFromCardNumber(tx.etollNumber, tx.merchant);
  return {
    monthKey: tx.monthKey,
    date: tx.date,
    driverLabel: cleanStr(matchedCard?.label || tx.merchant || 'Pengemudi', 120),
    maskedCard: maskCardNumber(tx.etollNumber),
    invoiceMasked: maskInvoiceNumber(tx.invoiceNumber),
    bank: cleanStr(matchedCard?.bank || tx.bank || bankInfo.bank, 40),
    amount: Math.max(0, Number(tx.amount) || 0),
    source: cleanStr(tx.source || 'Telegram Bot', 60),
    updatedAt: serverTimestamp(),
  };
}

// ---------- Public Reads (Guest Safe) ----------
export async function fetchAvailableSummaryMonths(): Promise<string[]> {
  const path = 'monthlySummaries';
  try {
    const q = query(
      collection(db, path),
      where('monthKey', '>=', '2000-01'),
      where('monthKey', '<=', '2099-12'),
      limit(120)
    );
    const snap = await getDocs(q);
    const months = snap.docs
      .map((d) => String(d.data().monthKey || d.id))
      .filter((m) => /^\d{4}-\d{2}$/.test(m));
    return Array.from(new Set(months)).sort().reverse();
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMonthlySummary(monthKey: string): Promise<MonthlySummary | null> {
  const path = `monthlySummaries/${monthKey}`;
  try {
    const snap = await getDoc(doc(db, 'monthlySummaries', monthKey));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      monthKey: String(data.monthKey || monthKey),
      openingBalance: Number(data.openingBalance || 0),
      depositTotal: Number(data.depositTotal || 0),
      spendingTotal: Number(data.spendingTotal || 0),
      closingBalance: Number(data.closingBalance || 0),
      transactionCount: Number(data.transactionCount || 0),
      activeDriverCount: Number(data.activeDriverCount || 0),
      bankTotals: (data.bankTotals || {}) as Record<string, BankSummaryItem>,
      dailyTotals: (data.dailyTotals || {}) as Record<string, DailySummaryItem>,
      driverSummaries: Array.isArray(data.driverSummaries)
        ? (data.driverSummaries as DriverSummaryItem[])
        : [],
      updatedAt: data.updatedAt,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchPublicTransactions(monthKey: string): Promise<PublicTransaction[]> {
  if (!/^\d{4}-\d{2}$/.test(monthKey) || monthKey < '2000-01' || monthKey > '2099-12') {
    return [];
  }
  const path = 'publicTransactions';
  try {
    const q = query(
      collection(db, path),
      where('monthKey', '==', monthKey),
      limit(300)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          monthKey: String(data.monthKey || monthKey),
          date: String(data.date || ''),
          driverLabel: String(data.driverLabel || 'Pengemudi'),
          maskedCard: String(data.maskedCard || '•••• ••••'),
          invoiceMasked: String(data.invoiceMasked || '—'),
          bank: String(data.bank || 'BCA'),
          amount: Number(data.amount || 0),
          source: String(data.source || 'Telegram Bot'),
          updatedAt: data.updatedAt,
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ---------- Admin Role & Bot Worker Registry ----------
export const BOT_WORKER_UID = 'rekaptoll-telegram-worker';

export async function checkAdminDocExists(uid: string): Promise<boolean> {
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function checkBotWorkerRegistered(): Promise<boolean> {
  return checkAdminDocExists(BOT_WORKER_UID);
}

export async function registerBotWorkerAdmin(): Promise<void> {
  const path = `admins/${BOT_WORKER_UID}`;
  try {
    await setDoc(doc(db, 'admins', BOT_WORKER_UID), {
      email: 'rekaptoll-telegram-worker@bot.local',
      label: 'Cloudflare Worker Telegram Bot',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function unregisterBotWorkerAdmin(): Promise<void> {
  const path = `admins/${BOT_WORKER_UID}`;
  try {
    await deleteDoc(doc(db, 'admins', BOT_WORKER_UID));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Admin Reads ----------
export async function fetchAdminTransactions(monthKey?: string): Promise<Transaction[]> {
  const path = 'transactions';
  try {
    const rows: Transaction[] = [];
    if (monthKey && monthKey !== 'ALL') {
      const snap = await getDocs(query(
        collection(db, path), where('monthKey', '==', monthKey), limit(500)
      ));
      rows.push(...snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id, monthKey: String(data.monthKey || ''), date: String(data.date || ''),
          etollNumber: String(data.etollNumber || ''),
          maskedCard: String(data.maskedCard || maskCardNumber(String(data.etollNumber || ''))),
          merchant: String(data.merchant || ''), amount: Number(data.amount || 0),
          invoiceNumber: String(data.invoiceNumber || ''), bank: String(data.bank || 'BCA'),
          source: String(data.source || 'Telegram Bot'), gdriveUrl: String(data.gdriveUrl || ''),
          createdAt: data.createdAt, updatedAt: data.updatedAt,
        };
      }));
    } else {
      // Cursor pagination keeps the complete five-year history available beyond 1,000 docs.
      let cursor: import('firebase/firestore').QueryDocumentSnapshot | undefined;
      while (true) {
        const pageQuery = cursor
          ? query(collection(db, path), orderBy(documentId()), startAfter(cursor), limit(500))
          : query(collection(db, path), orderBy(documentId()), limit(500));
        const snap = await getDocs(pageQuery);
        rows.push(...snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id, monthKey: String(data.monthKey || ''), date: String(data.date || ''),
            etollNumber: String(data.etollNumber || ''),
            maskedCard: String(data.maskedCard || maskCardNumber(String(data.etollNumber || ''))),
            merchant: String(data.merchant || ''), amount: Number(data.amount || 0),
            invoiceNumber: String(data.invoiceNumber || ''), bank: String(data.bank || 'BCA'),
            source: String(data.source || 'Telegram Bot'), gdriveUrl: String(data.gdriveUrl || ''),
            createdAt: data.createdAt, updatedAt: data.updatedAt,
          };
        }));
        if (snap.size < 500) break;
        cursor = snap.docs[snap.docs.length - 1];
      }
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
export async function fetchCards(): Promise<CardRecord[]> {
  const path = 'cards';
  try {
    const q = query(collection(db, path), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          number: String(data.number || ''),
          label: String(data.label || ''),
          nopol: String(data.nopol || ''),
          bank: String(data.bank || 'BCA'),
          nfcUid: String(data.nfcUid || ''),
          updatedAt: data.updatedAt,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label, 'id'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMasterDrivers(): Promise<MasterDriver[]> {
  const path = 'masterDrivers';
  try {
    const q = query(collection(db, path), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        name: String(d.data().name || ''),
        createdAt: d.data().createdAt,
        updatedAt: d.data().updatedAt,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMasterVehicles(): Promise<MasterVehicle[]> {
  const path = 'masterVehicles';
  try {
    const q = query(collection(db, path), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        plate: String(d.data().plate || ''),
        createdAt: d.data().createdAt,
        updatedAt: d.data().updatedAt,
      }))
      .sort((a, b) => a.plate.localeCompare(b.plate, 'id'));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchDepositHistory(monthKey?: string): Promise<DepositEntry[]> {
  const path = 'depositHistory';
  try {
    const rows: DepositEntry[] = [];
    if (monthKey && monthKey !== 'ALL') {
      const snap = await getDocs(query(
        collection(db, path), where('monthKey', '==', monthKey), limit(200)
      ));
      rows.push(...snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id, monthKey: String(data.monthKey || ''), date: String(data.date || ''),
          amount: Number(data.amount || 0), proofUrl: String(data.proofUrl || ''),
          proofName: String(data.proofName || ''), isOpening: Boolean(data.isOpening),
          note: String(data.note || ''), createdAt: data.createdAt, updatedAt: data.updatedAt,
        };
      }));
    } else {
      let cursor: import('firebase/firestore').QueryDocumentSnapshot | undefined;
      while (true) {
        const pageQuery = cursor
          ? query(collection(db, path), orderBy(documentId()), startAfter(cursor), limit(500))
          : query(collection(db, path), orderBy(documentId()), limit(500));
        const snap = await getDocs(pageQuery);
        rows.push(...snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id, monthKey: String(data.monthKey || ''), date: String(data.date || ''),
            amount: Number(data.amount || 0), proofUrl: String(data.proofUrl || ''),
            proofName: String(data.proofName || ''), isOpening: Boolean(data.isOpening),
            note: String(data.note || ''), createdAt: data.createdAt, updatedAt: data.updatedAt,
          };
        }));
        if (snap.size < 500) break;
        cursor = snap.docs[snap.docs.length - 1];
      }
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
export async function fetchSpjProfile(): Promise<SpjProfile> {
  const path = 'spjProfiles/default';
  try {
    const snap = await getDoc(doc(db, 'spjProfiles', 'default'));
    if (!snap.exists()) return { ...DEFAULT_SPJ_PROFILE };
    const data = snap.data();
    return {
      ...DEFAULT_SPJ_PROFILE,
      institutionName: String(data.institutionName || DEFAULT_SPJ_PROFILE.institutionName),
      companyName: String(data.companyName || DEFAULT_SPJ_PROFILE.companyName),
      unitOffice: String(data.unitOffice || DEFAULT_SPJ_PROFILE.unitOffice),
      ministry: String(data.ministry || DEFAULT_SPJ_PROFILE.ministry),
      division: String(data.division || DEFAULT_SPJ_PROFILE.division),
      city: String(data.city || DEFAULT_SPJ_PROFILE.city),
      ta: String(data.ta || DEFAULT_SPJ_PROFILE.ta),
      buktiNo: String(data.buktiNo || ''),
      spbyNo: String(data.spbyNo || ''),
      spbyDate: String(data.spbyDate || ''),
      mak: String(data.mak || ''),
      applicantTitle: String(data.applicantTitle || DEFAULT_SPJ_PROFILE.applicantTitle),
      applicantName: String(data.applicantName || DEFAULT_SPJ_PROFILE.applicantName),
      applicantNip: String(data.applicantNip || DEFAULT_SPJ_PROFILE.applicantNip),
      kasubditTitle: String(data.kasubditTitle || DEFAULT_SPJ_PROFILE.kasubditTitle),
      kasubditName: String(data.kasubditName || DEFAULT_SPJ_PROFILE.kasubditName),
      kasubditNip: String(data.kasubditNip || DEFAULT_SPJ_PROFILE.kasubditNip),
      ppkTitle: String(data.ppkTitle || DEFAULT_SPJ_PROFILE.ppkTitle),
      ppkName: String(data.ppkName || DEFAULT_SPJ_PROFILE.ppkName),
      ppkNip: String(data.ppkNip || DEFAULT_SPJ_PROFILE.ppkNip),
      bppTitle: String(data.bppTitle || DEFAULT_SPJ_PROFILE.bppTitle),
      bppName: String(data.bppName || DEFAULT_SPJ_PROFILE.bppName),
      bppNip: String(data.bppNip || DEFAULT_SPJ_PROFILE.bppNip),
      updatedAt: data.updatedAt,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchTelegramEvents(): Promise<TelegramEvent[]> {
  const path = 'telegramEvents';
  try {
    const q = query(collection(db, path), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      eventType: String(d.data().eventType || ''),
      summary: String(d.data().summary || ''),
      status: (d.data().status as TelegramEvent['status']) || 'info',
      createdAt: d.data().createdAt,
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ---------- Admin Writes ----------
export async function saveSpjProfile(profile: SpjProfile): Promise<void> {
  const path = 'spjProfiles/default';
  try {
    const ref = doc(db, 'spjProfiles', 'default');
    const existing = await getDoc(ref);
    const payload = {
      institutionName: cleanStr(profile.institutionName, 160),
      companyName: cleanStr(profile.companyName, 160),
      unitOffice: cleanStr(profile.unitOffice, 160),
      ministry: cleanStr(profile.ministry, 200),
      division: cleanStr(profile.division, 160),
      city: cleanStr(profile.city, 80),
      ta: cleanStr(profile.ta, 16),
      buktiNo: cleanStr(profile.buktiNo, 80),
      spbyNo: cleanStr(profile.spbyNo, 80),
      spbyDate: cleanStr(profile.spbyDate, 80),
      mak: cleanStr(profile.mak, 100),
      applicantTitle: cleanStr(profile.applicantTitle, 120),
      applicantName: cleanStr(profile.applicantName, 140),
      applicantNip: cleanStr(profile.applicantNip, 40),
      kasubditTitle: cleanStr(profile.kasubditTitle, 120),
      kasubditName: cleanStr(profile.kasubditName, 140),
      kasubditNip: cleanStr(profile.kasubditNip, 40),
      ppkTitle: cleanStr(profile.ppkTitle, 120),
      ppkName: cleanStr(profile.ppkName, 140),
      ppkNip: cleanStr(profile.ppkNip, 40),
      bppTitle: cleanStr(profile.bppTitle, 120),
      bppName: cleanStr(profile.bppName, 140),
      bppNip: cleanStr(profile.bppNip, 40),
      updatedAt: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addCard(input: {
  label: string;
  nopol: string;
  number: string;
  bank: string;
  nfcUid?: string;
}): Promise<string> {
  const digits = input.number.replace(/\D/g, '');
  if (digits.length !== 16) throw new Error('Nomor kartu e-Toll wajib tepat 16 digit.');
  const id = toSafeFirestoreId('card', `${digits.slice(-4)}_${Date.now()}`);
  const path = `cards/${id}`;
  try {
    await setDoc(doc(db, 'cards', id), {
      number: formatCardNumber(digits),
      label: cleanStr(input.label, 120),
      nopol: cleanStr(normalizePlate(input.nopol), 32),
      bank: cleanStr(input.bank || detectBankFromCardNumber(digits, input.label).bank, 40),
      nfcUid: cleanStr(input.nfcUid || '', 64),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCardRecord(card: CardRecord): Promise<void> {
  const digits = card.number.replace(/\D/g, '');
  if (digits.length !== 16) throw new Error('Nomor kartu e-Toll wajib tepat 16 digit.');
  const path = `cards/${card.id}`;
  try {
    await updateDoc(doc(db, 'cards', card.id), {
      number: formatCardNumber(digits),
      label: cleanStr(card.label, 120),
      nopol: cleanStr(normalizePlate(card.nopol), 32),
      bank: cleanStr(card.bank, 40),
      nfcUid: cleanStr(card.nfcUid || '', 64),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCardRecord(cardId: string): Promise<void> {
  const path = `cards/${cardId}`;
  try {
    await deleteDoc(doc(db, 'cards', cardId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCardPairingsBatch(
  draftUpdates: Array<{ card: CardRecord; label: string; nopol: string }>
): Promise<void> {
  const path = 'cards';
  try {
    const batch = writeBatch(db);
    draftUpdates.forEach(({ card, label, nopol }) => {
      batch.update(doc(db, 'cards', card.id), {
        label: cleanStr(label, 120),
        nopol: cleanStr(normalizePlate(nopol), 32),
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addMasterDriver(name: string): Promise<string> {
  const cleanName = cleanStr(name, 120);
  if (!cleanName) throw new Error('Nama driver wajib diisi.');
  const id = toSafeFirestoreId('drv', `${cleanName.toLowerCase()}_${Date.now()}`);
  const path = `masterDrivers/${id}`;
  try {
    await setDoc(doc(db, 'masterDrivers', id), {
      name: cleanName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMasterDriver(
  driver: MasterDriver,
  newName: string,
  linkedCards: CardRecord[]
): Promise<void> {
  const cleanName = cleanStr(newName, 120);
  if (!cleanName) throw new Error('Nama driver wajib diisi.');
  const path = `masterDrivers/${driver.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'masterDrivers', driver.id), {
      name: cleanName,
      updatedAt: serverTimestamp(),
    });
    linkedCards.forEach((card) => {
      batch.update(doc(db, 'cards', card.id), {
        label: cleanName,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMasterDriver(driverId: string): Promise<void> {
  const path = `masterDrivers/${driverId}`;
  try {
    await deleteDoc(doc(db, 'masterDrivers', driverId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function addMasterVehicle(plate: string): Promise<string> {
  const cleanPlate = cleanStr(normalizePlate(plate), 32);
  if (!cleanPlate) throw new Error('Nomor polisi wajib diisi.');
  const id = toSafeFirestoreId('veh', `${cleanPlate.toLowerCase()}_${Date.now()}`);
  const path = `masterVehicles/${id}`;
  try {
    await setDoc(doc(db, 'masterVehicles', id), {
      plate: cleanPlate,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMasterVehicle(
  vehicle: MasterVehicle,
  newPlate: string,
  linkedCards: CardRecord[]
): Promise<void> {
  const cleanPlate = cleanStr(normalizePlate(newPlate), 32);
  if (!cleanPlate) throw new Error('Nomor polisi wajib diisi.');
  const path = `masterVehicles/${vehicle.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'masterVehicles', vehicle.id), {
      plate: cleanPlate,
      updatedAt: serverTimestamp(),
    });
    linkedCards.forEach((card) => {
      batch.update(doc(db, 'cards', card.id), {
        nopol: cleanPlate,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMasterVehicle(vehicleId: string): Promise<void> {
  const path = `masterVehicles/${vehicleId}`;
  try {
    await deleteDoc(doc(db, 'masterVehicles', vehicleId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function logTelegramEvent(
  eventType: string,
  summary: string,
  status: TelegramEvent['status']
): Promise<void> {
  const id = toSafeFirestoreId('tg', String(Date.now()));
  const path = `telegramEvents/${id}`;
  try {
    await setDoc(doc(db, 'telegramEvents', id), {
      eventType: cleanStr(eventType, 60),
      summary: cleanStr(summary, 300),
      status,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ---------- Batch Commit Helper ----------
async function commitOperationsInChunks(
  ops: Array<
    | { type: 'set' | 'update'; path: [string, string]; data: DocumentData }
    | { type: 'delete'; path: [string, string] }
  >
) {
  const CHUNK_SIZE = 350;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK_SIZE);
    for (const op of slice) {
      const ref = doc(db, op.path[0], op.path[1]);
      if (op.type === 'set') {
        batch.set(ref, op.data);
      } else if (op.type === 'update') {
        batch.update(ref, op.data);
      } else {
        batch.delete(ref);
      }
    }
    await batch.commit();
  }
}

// ---------- Recalculate & Publish Guest-Safe Summaries ----------
export async function recalculateAndPublishSummaries(
  allTxs?: Transaction[],
  allDeposits?: DepositEntry[],
  allCards?: CardRecord[]
): Promise<{ monthsPublished: number; transactionsPublished: number }> {
  const txs = allTxs ?? (await fetchAdminTransactions('ALL'));
  const deposits = allDeposits ?? (await fetchDepositHistory('ALL'));
  const cards = allCards ?? (await fetchCards());
  const cardMap = buildDriverNameMap(cards);

  const isValidRangeMonth = (m: string) =>
    /^\d{4}-\d{2}$/.test(m) && m >= '2000-01' && m <= '2099-12';

  const monthSet = new Set<string>();
  const currentMonth = getCurrentYearMonth();
  if (isValidRangeMonth(currentMonth)) monthSet.add(currentMonth);
  txs.forEach((t) => {
    if (isValidRangeMonth(t.monthKey)) monthSet.add(t.monthKey);
  });
  deposits.forEach((d) => {
    if (isValidRangeMonth(d.monthKey)) monthSet.add(d.monthKey);
  });

  const sortedMonths = Array.from(monthSet).sort();
  let runningClosing = 0;

  const ops: Array<{ type: 'set'; path: [string, string]; data: DocumentData }> = [];

  for (const monthKey of sortedMonths) {
    const monthTxs = txs.filter((t) => t.monthKey === monthKey);
    const monthDeposits = deposits.filter((d) => d.monthKey === monthKey);

    const depositTotal = monthDeposits.reduce((s, d) => s + (Number(d.amount) || 0), 0);
    const spendingTotal = monthTxs.reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const openingBalance = runningClosing;
    const closingBalance = openingBalance + depositTotal - spendingTotal;
    runningClosing = closingBalance;

    const bankTotals: Record<string, BankSummaryItem> = {};
    const dailyTotals: Record<string, DailySummaryItem> = {};
    const driverMap: Record<string, DriverSummaryItem> = {};

    monthTxs.forEach((tx) => {
      const digits = tx.etollNumber.replace(/\D/g, '');
      const card = cardMap.get(digits);
      const bankInfo = detectBankFromCardNumber(tx.etollNumber, tx.merchant);
      const bankKey = cleanStr(card?.bank || tx.bank || bankInfo.bank, 40) || 'Lainnya';

      if (!bankTotals[bankKey]) {
        bankTotals[bankKey] = {
          bank: bankKey,
          label: bankInfo.label,
          total: 0,
          count: 0,
        };
      }
      bankTotals[bankKey].total += Number(tx.amount) || 0;
      bankTotals[bankKey].count += 1;

      if (/^\d{4}-\d{2}-\d{2}$/.test(tx.date)) {
        if (!dailyTotals[tx.date]) {
          dailyTotals[tx.date] = { total: 0, count: 0 };
        }
        dailyTotals[tx.date].total += Number(tx.amount) || 0;
        dailyTotals[tx.date].count += 1;
      }

      const driverKey = buildDriverSummaryKey(tx.etollNumber, tx.merchant);
      if (!driverMap[driverKey]) {
        driverMap[driverKey] = {
          key: driverKey,
          label: cleanStr(card?.label || tx.merchant || 'Pengemudi', 120),
          nopolMasked: maskNopol(card?.nopol || ''),
          maskedCard: maskCardNumber(tx.etollNumber),
          bank: bankKey,
          total: 0,
          count: 0,
        };
      }
      driverMap[driverKey].total += Number(tx.amount) || 0;
      driverMap[driverKey].count += 1;
    });

    const driverSummaries = Object.values(driverMap)
      .sort((a, b) => b.total - a.total)
      .slice(0, 100);

    ops.push({
      type: 'set',
      path: ['monthlySummaries', monthKey],
      data: {
        monthKey,
        openingBalance,
        depositTotal,
        spendingTotal,
        closingBalance,
        transactionCount: monthTxs.length,
        activeDriverCount: driverSummaries.length,
        bankTotals,
        dailyTotals,
        driverSummaries,
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const tx of txs) {
    ops.push({
      type: 'set',
      path: ['publicTransactions', tx.id],
      data: buildPublicTransactionPayload(tx, cardMap),
    });
  }

  try {
    await commitOperationsInChunks(ops);
    return {
      monthsPublished: sortedMonths.length,
      transactionsPublished: txs.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'monthlySummaries/publicTransactions');
  }
}

// ---------- Export Full Firestore Backup ----------
export async function exportFirestoreBackup() {
  const [transactions, cards, masterDrivers, masterVehicles, depositHistory, spjProfile] =
    await Promise.all([
      fetchAdminTransactions('ALL'),
      fetchCards(),
      fetchMasterDrivers(),
      fetchMasterVehicles(),
      fetchDepositHistory('ALL'),
      fetchSpjProfile(),
    ]);

  return {
    format: 'rekaptoll-firestore-backup',
    version: 2,
    exportedAt: new Date().toISOString(),
    data: {
      transactions: transactions.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
      cards: cards.map(({ updatedAt: _u, ...rest }) => rest),
      masterDrivers: masterDrivers.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
      masterVehicles: masterVehicles.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
      depositHistory: depositHistory.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
      spjProfile: { ...spjProfile, updatedAt: undefined },
    },
  };
}

// ---------- Unified Backup Importer (Firestore v2 & Legacy RTDB v1 Converter) ----------
export interface ParsedBackupPayload {
  sourceFormat: 'firestore-v2' | 'rtdb-legacy-v1';
  counts: {
    transactions: number;
    cards: number;
    drivers: number;
    vehicles: number;
    deposits: number;
    months: number;
  };
  transactions: Transaction[];
  cards: CardRecord[];
  drivers: MasterDriver[];
  vehicles: MasterVehicle[];
  deposits: DepositEntry[];
  spjProfile: SpjProfile;
}

export function parseBackupFileJson(raw: unknown): ParsedBackupPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('File JSON tidak valid.');
  }
  const obj = raw as Record<string, unknown>;

  if (obj.format === 'rekaptoll-firestore-backup' && obj.data && typeof obj.data === 'object') {
    const data = obj.data as Record<string, unknown>;
    const transactions: Transaction[] = Array.isArray(data.transactions)
      ? data.transactions
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => {
            const date = cleanStr(item.date || '', 10);
            const monthKey = /^\d{4}-\d{2}/.test(String(item.monthKey || date))
              ? String(item.monthKey || date).slice(0, 7)
              : getCurrentYearMonth();
            const etollNumber = formatCardNumber(String(item.etollNumber || ''));
            const bankInfo = detectBankFromCardNumber(etollNumber, String(item.merchant || ''));
            return {
              id: toSafeFirestoreId('tx', String(item.id || `${monthKey}_${idx}`)),
              monthKey,
              date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : `${monthKey}-01`,
              etollNumber: cleanStr(etollNumber, 24),
              maskedCard: maskCardNumber(etollNumber),
              merchant: cleanStr(item.merchant || 'Pengemudi', 150),
              amount: Math.max(0, Number(item.amount) || 0),
              invoiceNumber: cleanStr(item.invoiceNumber || `INV-${idx + 1}`, 120),
              bank: cleanStr(item.bank || bankInfo.bank, 40),
              source: cleanStr(item.source || 'Backup Import', 60),
              gdriveUrl: isValidHttpsOrEmpty(String(item.gdriveUrl || '')),
            };
          })
      : [];

    const cards: CardRecord[] = Array.isArray(data.cards)
      ? data.cards
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => {
            const digits = String(item.number || '').replace(/\D/g, '');
            const detected = detectBankFromCardNumber(digits, String(item.label || ''));
            return {
              id: toSafeFirestoreId('card', String(item.id || digits.slice(-4) || idx)),
              number: formatCardNumber(digits),
              label: cleanStr(item.label || '', 120),
              nopol: cleanStr(normalizePlate(String(item.nopol || '')), 32),
              bank: cleanStr(item.bank || detected.bank, 40),
              nfcUid: cleanStr(item.nfcUid || '', 64),
            };
          })
          .filter((c) => c.number.replace(/\D/g, '').length === 16)
      : [];

    const drivers: MasterDriver[] = Array.isArray(data.masterDrivers)
      ? data.masterDrivers
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => ({
            id: toSafeFirestoreId('drv', String(item.id || item.name || idx)),
            name: cleanStr(item.name || '', 120),
          }))
          .filter((d) => d.name.length > 0)
      : [];

    const vehicles: MasterVehicle[] = Array.isArray(data.masterVehicles)
      ? data.masterVehicles
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => ({
            id: toSafeFirestoreId('veh', String(item.id || item.plate || idx)),
            plate: cleanStr(normalizePlate(String(item.plate || '')), 32),
          }))
          .filter((v) => v.plate.length > 0)
      : [];

    const deposits: DepositEntry[] = Array.isArray(data.depositHistory)
      ? data.depositHistory
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => {
            const date = cleanStr(item.date || '', 10);
            const monthKey = /^\d{4}-\d{2}$/.test(String(item.monthKey || ''))
              ? String(item.monthKey)
              : date.slice(0, 7) || getCurrentYearMonth();
            return {
              id: toSafeFirestoreId('dep', String(item.id || `${monthKey}_${idx}`)),
              monthKey,
              date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : `${monthKey}-01`,
              amount: Number(item.amount) || 0,
              proofUrl: isValidHttpsOrEmpty(String(item.proofUrl || '')),
              proofName: cleanStr(item.proofName || '', 160),
              isOpening: Boolean(item.isOpening),
              note: cleanStr(item.note || '', 240),
            };
          })
      : [];

    const spjRaw = (data.spjProfile || {}) as Record<string, unknown>;
    const spjProfile: SpjProfile = {
      ...DEFAULT_SPJ_PROFILE,
      ...Object.fromEntries(
        Object.keys(DEFAULT_SPJ_PROFILE).map((k) => [
          k,
          spjRaw[k] !== undefined && spjRaw[k] !== null
            ? String(spjRaw[k])
            : String((DEFAULT_SPJ_PROFILE as unknown as Record<string, unknown>)[k] ?? ''),
        ])
      ),
    } as SpjProfile;

    const months = new Set([
      ...transactions.map((t) => t.monthKey),
      ...deposits.map((d) => d.monthKey),
    ]);

    return {
      sourceFormat: 'firestore-v2',
      counts: {
        transactions: transactions.length,
        cards: cards.length,
        drivers: drivers.length,
        vehicles: vehicles.length,
        deposits: deposits.length,
        months: months.size,
      },
      transactions,
      cards,
      drivers,
      vehicles,
      deposits,
      spjProfile,
    };
  }

  // Legacy RTDB backup format: rekaptoll-firebase-backup (version 1)
  if (obj.format === 'rekaptoll-firebase-backup' && obj.data && typeof obj.data === 'object') {
    const data = obj.data as Record<string, unknown>;
    const transactions: Transaction[] = [];
    const txByMonth = (data.transactionsByMonth || {}) as Record<string, Record<string, Record<string, unknown>>>;
    Object.entries(txByMonth).forEach(([monthKey, entries]) => {
      if (!/^\d{4}-\d{2}$/.test(monthKey) || !entries || typeof entries !== 'object') return;
      Object.entries(entries).forEach(([key, tx]) => {
        if (!tx || typeof tx !== 'object') return;
        const rawDate = cleanStr(tx.date || `${monthKey}-01`, 10);
        const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : `${monthKey}-01`;
        const formatted = formatCardNumber(String(tx.etollNumber || ''));
        const bankInfo = detectBankFromCardNumber(formatted, String(tx.merchant || ''));
        transactions.push({
          id: toSafeFirestoreId('tx', String(tx.id || key)),
          monthKey,
          date,
          etollNumber: cleanStr(formatted, 24),
          maskedCard: maskCardNumber(formatted),
          merchant: cleanStr(tx.merchant || 'Pengemudi', 150),
          amount: Math.max(0, Number(tx.amount) || 0),
          invoiceNumber: cleanStr(tx.invoiceNumber || key, 120),
          bank: cleanStr(bankInfo.bank, 40),
          source: cleanStr(tx.source || 'Telegram Bot', 60),
          gdriveUrl: isValidHttpsOrEmpty(String(tx.gdriveUrl || tx.driveFileUrl || '')),
        });
      });
    });

    const cardsObj = (data.cards || {}) as Record<string, Record<string, unknown>>;
    const cards: CardRecord[] = Object.entries(cardsObj)
      .filter(([, c]) => c && typeof c === 'object')
      .map(([key, c]) => {
        const digits = String(c.number || '').replace(/\D/g, '');
        const detected = detectBankFromCardNumber(digits, String(c.label || ''));
        return {
          id: toSafeFirestoreId('card', String(c.id || key)),
          number: formatCardNumber(digits),
          label: cleanStr(c.label || '', 120),
          nopol: cleanStr(normalizePlate(String(c.nopol || '')), 32),
          bank: cleanStr(c.bank || detected.bank, 40),
          nfcUid: cleanStr(c.nfcUid || '', 64),
        };
      })
      .filter((c) => c.number.replace(/\D/g, '').length === 16);

    const driversObj = (data.masterDrivers || {}) as Record<string, unknown>;
    const drivers: MasterDriver[] = Object.entries(driversObj)
      .map(([key, val]) => ({
        id: toSafeFirestoreId('drv', key),
        name: cleanStr(val, 120),
      }))
      .filter((d) => d.name.length > 0);

    const vehiclesObj = (data.masterVehicles || {}) as Record<string, unknown>;
    const vehicles: MasterVehicle[] = Object.entries(vehiclesObj)
      .map(([key, val]) => ({
        id: toSafeFirestoreId('veh', key),
        plate: cleanStr(normalizePlate(String(val || '')), 32),
      }))
      .filter((v) => v.plate.length > 0);

    const deposits: DepositEntry[] = [];
    const depByMonth = (data.monthlyDepositHistory || {}) as Record<string, Record<string, Record<string, unknown>>>;
    Object.entries(depByMonth).forEach(([monthKey, entries]) => {
      if (!/^\d{4}-\d{2}$/.test(monthKey) || !entries || typeof entries !== 'object') return;
      Object.entries(entries).forEach(([key, entry]) => {
        if (!entry || typeof entry !== 'object') return;
        const rawDate = cleanStr(entry.date || `${monthKey}-01`, 10);
        const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : `${monthKey}-01`;
        deposits.push({
          id: toSafeFirestoreId('dep', String(entry.id || key)),
          monthKey,
          date,
          amount: Number(entry.amount) || 0,
          proofUrl: isValidHttpsOrEmpty(String(entry.proofUrl || entry.proofData || '')),
          proofName: cleanStr(entry.proofName || '', 160),
          isOpening: String(entry.id || key).startsWith('opening_'),
          note: cleanStr(entry.note || 'Migrasi RTDB', 240),
        });
      });
    });

    const spjRaw = (data.spjProfile || {}) as Record<string, unknown>;
    const spjProfile: SpjProfile = {
      ...DEFAULT_SPJ_PROFILE,
      ...Object.fromEntries(
        Object.keys(DEFAULT_SPJ_PROFILE).map((k) => [
          k,
          spjRaw[k] !== undefined && spjRaw[k] !== null
            ? String(spjRaw[k])
            : String((DEFAULT_SPJ_PROFILE as unknown as Record<string, unknown>)[k] ?? ''),
        ])
      ),
    } as SpjProfile;

    const months = new Set([
      ...transactions.map((t) => t.monthKey),
      ...deposits.map((d) => d.monthKey),
    ]);

    return {
      sourceFormat: 'rtdb-legacy-v1',
      counts: {
        transactions: transactions.length,
        cards: cards.length,
        drivers: drivers.length,
        vehicles: vehicles.length,
        deposits: deposits.length,
        months: months.size,
      },
      transactions,
      cards,
      drivers,
      vehicles,
      deposits,
      spjProfile,
    };
  }

  throw new Error('Format file backup tidak dikenali. Gunakan backup Firestore v2 atau backup RTDB RekapToll v1.');
}

export async function importParsedBackupToFirestore(payload: ParsedBackupPayload): Promise<{
  monthsPublished: number;
  transactionsPublished: number;
}> {
  const [existingTxs, existingDrivers, existingVehicles, existingDeposits] = await Promise.all([
    fetchAdminTransactions('ALL'),
    fetchMasterDrivers(),
    fetchMasterVehicles(),
    fetchDepositHistory('ALL'),
  ]);
  const existingTxIds = new Set(existingTxs.map((t) => t.id));
  const existingDriverIds = new Set(existingDrivers.map((d) => d.id));
  const existingVehicleIds = new Set(existingVehicles.map((v) => v.id));
  const existingDepositIds = new Set(existingDeposits.map((d) => d.id));

  const ops: Array<{ type: 'set' | 'update'; path: [string, string]; data: DocumentData }> = [];

  payload.cards.forEach((c) => {
    ops.push({
      type: 'set',
      path: ['cards', c.id],
      data: {
        number: c.number,
        label: c.label,
        nopol: c.nopol,
        bank: c.bank,
        nfcUid: c.nfcUid,
        updatedAt: serverTimestamp(),
      },
    });
  });

  payload.drivers.forEach((d) => {
    const exists = existingDriverIds.has(d.id);
    ops.push({
      type: exists ? 'update' : 'set',
      path: ['masterDrivers', d.id],
      data: exists
        ? {
            name: d.name,
            updatedAt: serverTimestamp(),
          }
        : {
            name: d.name,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
    });
  });

  payload.vehicles.forEach((v) => {
    const exists = existingVehicleIds.has(v.id);
    ops.push({
      type: exists ? 'update' : 'set',
      path: ['masterVehicles', v.id],
      data: exists
        ? {
            plate: v.plate,
            updatedAt: serverTimestamp(),
          }
        : {
            plate: v.plate,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
    });
  });

  payload.deposits.forEach((dep) => {
    const exists = existingDepositIds.has(dep.id);
    const baseData = {
      monthKey: dep.monthKey,
      date: dep.date,
      amount: dep.amount,
      proofUrl: dep.proofUrl,
      proofName: dep.proofName,
      isOpening: dep.isOpening,
      note: dep.note,
      updatedAt: serverTimestamp(),
    };
    ops.push({
      type: exists ? 'update' : 'set',
      path: ['depositHistory', dep.id],
      data: exists ? baseData : { ...baseData, createdAt: serverTimestamp() },
    });
  });

  payload.transactions.forEach((tx) => {
    const exists = existingTxIds.has(tx.id);
    const baseData = {
      monthKey: tx.monthKey,
      date: tx.date,
      etollNumber: tx.etollNumber,
      maskedCard: tx.maskedCard,
      merchant: tx.merchant,
      amount: tx.amount,
      invoiceNumber: tx.invoiceNumber,
      bank: tx.bank,
      source: tx.source,
      gdriveUrl: tx.gdriveUrl,
      updatedAt: serverTimestamp(),
    };
    ops.push({
      type: exists ? 'update' : 'set',
      path: ['transactions', tx.id],
      data: exists ? baseData : { ...baseData, createdAt: serverTimestamp() },
    });
  });

  ops.push({
    type: 'set',
    path: ['spjProfiles', 'default'],
    data: {
      institutionName: cleanStr(payload.spjProfile.institutionName, 160),
      companyName: cleanStr(payload.spjProfile.companyName, 160),
      unitOffice: cleanStr(payload.spjProfile.unitOffice, 160),
      ministry: cleanStr(payload.spjProfile.ministry, 200),
      division: cleanStr(payload.spjProfile.division, 160),
      city: cleanStr(payload.spjProfile.city, 80),
      ta: cleanStr(payload.spjProfile.ta, 16),
      buktiNo: cleanStr(payload.spjProfile.buktiNo, 80),
      spbyNo: cleanStr(payload.spjProfile.spbyNo, 80),
      spbyDate: cleanStr(payload.spjProfile.spbyDate, 80),
      mak: cleanStr(payload.spjProfile.mak, 100),
      applicantTitle: cleanStr(payload.spjProfile.applicantTitle, 120),
      applicantName: cleanStr(payload.spjProfile.applicantName, 140),
      applicantNip: cleanStr(payload.spjProfile.applicantNip, 40),
      kasubditTitle: cleanStr(payload.spjProfile.kasubditTitle, 120),
      kasubditName: cleanStr(payload.spjProfile.kasubditName, 140),
      kasubditNip: cleanStr(payload.spjProfile.kasubditNip, 40),
      ppkTitle: cleanStr(payload.spjProfile.ppkTitle, 120),
      ppkName: cleanStr(payload.spjProfile.ppkName, 140),
      ppkNip: cleanStr(payload.spjProfile.ppkNip, 40),
      bppTitle: cleanStr(payload.spjProfile.bppTitle, 120),
      bppName: cleanStr(payload.spjProfile.bppName, 140),
      bppNip: cleanStr(payload.spjProfile.bppNip, 40),
      updatedAt: serverTimestamp(),
    },
  });

  try {
    await commitOperationsInChunks(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'backupImport');
  }

  return recalculateAndPublishSummaries(payload.transactions, payload.deposits, payload.cards);
}
