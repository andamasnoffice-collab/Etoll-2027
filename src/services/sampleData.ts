import type { ParsedBackupPayload } from './firestoreService';
import { DEFAULT_SPJ_PROFILE } from '../types/rekaptoll';
import { getCurrentYearMonth, maskCardNumber } from '../utils/formatters';

export function buildSampleSeedPayload(): ParsedBackupPayload {
  const monthKey = getCurrentYearMonth();
  const cards = [
    { id: 'card_5664', number: '6013 5001 9148 5664', label: 'Saiful Pramono', nopol: 'AD 1214 XU', bank: 'BCA', nfcUid: '04A2B3C4D5E6' },
    { id: 'card_2353', number: '6013 5001 8192 2353', label: 'Sanuova Brita Shina', nopol: 'AD 1450 YU', bank: 'BCA', nfcUid: '04B1C2D3E4F5' },
    { id: 'card_6016', number: '6032 9801 8192 6016', label: 'Muhamad Haikal Zaki', nopol: 'AD 1899 ZU', bank: 'Mandiri', nfcUid: '04C3D4E5F6A1' },
    { id: 'card_7961', number: '6018 5001 8476 7961', label: 'Supriyanto', nopol: 'AD 1102 XU', bank: 'BRI', nfcUid: '' },
    { id: 'card_8715', number: '7546 5001 8671 8715', label: 'Latif Aliansyah', nopol: 'AD 1775 XU', bank: 'BNI', nfcUid: '' },
  ];

  const drivers = cards.map((c, idx) => ({ id: `drv_sample_${idx + 1}`, name: c.label }));
  const vehicles = cards.map((c, idx) => ({ id: `veh_sample_${idx + 1}`, plate: c.nopol }));

  const transactions = [
    { id: `tx_${monthKey}_01`, monthKey, date: `${monthKey}-02`, etollNumber: cards[0].number, maskedCard: maskCardNumber(cards[0].number), merchant: cards[0].label, amount: 3000000, invoiceNumber: `BK-${monthKey.slice(5)}/01`, bank: 'BCA', source: 'Telegram Bot', gdriveUrl: '' },
    { id: `tx_${monthKey}_02`, monthKey, date: `${monthKey}-04`, etollNumber: cards[1].number, maskedCard: maskCardNumber(cards[1].number), merchant: cards[1].label, amount: 2500000, invoiceNumber: `BK-${monthKey.slice(5)}/02`, bank: 'BCA', source: 'Telegram Bot', gdriveUrl: '' },
    { id: `tx_${monthKey}_03`, monthKey, date: `${monthKey}-06`, etollNumber: cards[2].number, maskedCard: maskCardNumber(cards[2].number), merchant: cards[2].label, amount: 2200000, invoiceNumber: `BK-${monthKey.slice(5)}/03`, bank: 'Mandiri', source: 'Telegram Bot', gdriveUrl: '' },
    { id: `tx_${monthKey}_04`, monthKey, date: `${monthKey}-09`, etollNumber: cards[3].number, maskedCard: maskCardNumber(cards[3].number), merchant: cards[3].label, amount: 1500000, invoiceNumber: `BK-${monthKey.slice(5)}/04`, bank: 'BRI', source: 'Telegram Bot', gdriveUrl: '' },
    { id: `tx_${monthKey}_05`, monthKey, date: `${monthKey}-12`, etollNumber: cards[4].number, maskedCard: maskCardNumber(cards[4].number), merchant: cards[4].label, amount: 1200000, invoiceNumber: `BK-${monthKey.slice(5)}/05`, bank: 'BNI', source: 'Telegram Bot', gdriveUrl: '' },
    { id: `tx_${monthKey}_06`, monthKey, date: `${monthKey}-15`, etollNumber: cards[0].number, maskedCard: maskCardNumber(cards[0].number), merchant: cards[0].label, amount: 1000000, invoiceNumber: `BK-${monthKey.slice(5)}/06`, bank: 'BCA', source: 'Telegram Bot', gdriveUrl: '' },
    { id: `tx_${monthKey}_07`, monthKey, date: `${monthKey}-18`, etollNumber: cards[2].number, maskedCard: maskCardNumber(cards[2].number), merchant: cards[2].label, amount: 800000, invoiceNumber: `BK-${monthKey.slice(5)}/07`, bank: 'Mandiri', source: 'Telegram Bot', gdriveUrl: '' },
  ];

  const deposits = [
    {
      id: `dep_${monthKey}_01`,
      monthKey,
      date: `${monthKey}-01`,
      amount: 15000000,
      proofUrl: '',
      proofName: '',
      isOpening: false,
      note: 'Pengisian kasbon awal periode (contoh)',
    },
  ];

  return {
    sourceFormat: 'firestore-v2',
    counts: {
      transactions: transactions.length,
      cards: cards.length,
      drivers: drivers.length,
      vehicles: vehicles.length,
      deposits: deposits.length,
      months: 1,
    },
    transactions,
    cards,
    drivers,
    vehicles,
    deposits,
    spjProfile: {
      ...DEFAULT_SPJ_PROFILE,
      buktiNo: `BK-${monthKey.slice(5)}/${monthKey.slice(0, 4)}/01`,
      spbyNo: `104/UN27/SPBY/${monthKey.slice(0, 4)}`,
      mak: '023.17.WA.525111',
    },
  };
}
